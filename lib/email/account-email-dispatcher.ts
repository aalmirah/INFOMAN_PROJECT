
import "server-only";

import { randomUUID } from "node:crypto";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  EmailDeliveryError,
  sendApprovalEmail,
  sendRejectionEmail,
} from "@/lib/email/approval-email";

const MAX_EVENTS_PER_RUN = 60;
const MAX_ATTEMPTS = 8;
const CLAIM_LEASE_SECONDS = 120;
const MAX_RETRY_SECONDS = 60 * 60;

type DispatchSummary = {
  claimed: number;
  sent: number;
  retryScheduled: number;
  permanentlyFailed: number;
  leaseLost: number;
};

type ClaimedEvent = {
  event_id: string;
  profile_id: string | null;
  profile_id_snapshot: string;
  notification_type: "account_approved" | "account_rejected";
  recipient_email: string;
  recipient_first_name: string | null;
  recipient_last_name: string | null;
  status: "sending";
  attempt_count: number;
  lease_token: string;
  lease_expires_at: string;
};

class DispatchFailure extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "DispatchFailure";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isValidRecipient(value: unknown): value is string {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    !/[\r\n]/.test(value) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function validateEvent(value: unknown): value is ClaimedEvent {
  if (!isRecord(value)) return false;

  return isUuid(value.event_id) &&
    (value.profile_id === null || isUuid(value.profile_id)) &&
    isUuid(value.profile_id_snapshot) &&
    (value.profile_id === null ||
      value.profile_id === value.profile_id_snapshot) &&
    (value.notification_type === "account_approved" ||
      value.notification_type === "account_rejected") &&
    isValidRecipient(value.recipient_email) &&
    (value.recipient_first_name === null ||
      typeof value.recipient_first_name === "string") &&
    (value.recipient_last_name === null ||
      typeof value.recipient_last_name === "string") &&
    value.status === "sending" &&
    typeof value.attempt_count === "number" &&
    Number.isInteger(value.attempt_count) &&
    value.attempt_count >= 1 &&
    isUuid(value.lease_token) &&
    typeof value.lease_expires_at === "string" &&
    Number.isFinite(Date.parse(value.lease_expires_at));
}

function getIdentity(value: unknown): {
  event_id: string;
  lease_token: string;
} | null {
  if (!isRecord(value) || !isUuid(value.event_id) || !isUuid(value.lease_token)) {
    return null;
  }

  return { event_id: value.event_id, lease_token: value.lease_token };
}

function getErrorCode(error: unknown): string | undefined {
  if (!isRecord(error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

function getSetupBaseUrl(): URL {
  const configured = process.env.APPROVAL_EMAIL_APP_BASE_URL;

  if (!configured) {
    throw new DispatchFailure(
      "Password setup link configuration is temporarily unavailable.",
      true,
    );
  }

  let url: URL;

  try {
    url = new URL(configured);
  } catch {
    throw new DispatchFailure(
      "Password setup link configuration is temporarily unavailable.",
      true,
    );
  }

  const localHost = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new DispatchFailure(
      "Password setup link configuration is invalid.",
      false,
    );
  }

  return url;
}

function createSetupUrl(tokenHash: string): string {
  const url = new URL("/auth/callback", getSetupBaseUrl());
  url.searchParams.set("token_hash", tokenHash);
  url.searchParams.set("type", "recovery");
  url.searchParams.set("next", "/reset-password/confirm");
  return url.toString();
}

async function generateSetupUrl(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  email: string,
): Promise<string> {
  const { data, error } = await supabase.auth.admin.generateLink({
    type: "recovery",
    email,
  });

  const tokenHash = data?.properties?.hashed_token;

  if (error || typeof tokenHash !== "string" || !tokenHash) {
    const status = isRecord(error) ? error.status : undefined;

    console.error("Password setup link generation failed.", {
      status,
      code: getErrorCode(error),
    });

    const retryable =
      typeof status !== "number" ||
      status === 408 ||
      status === 425 ||
      status === 429 ||
      status >= 500;

    throw new DispatchFailure(
      retryable
        ? "Password setup link service is temporarily unavailable."
        : "Password setup link could not be created for this account.",
      retryable,
    );
  }

  return createSetupUrl(tokenHash);
}

async function renewLease(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  event: Pick<ClaimedEvent, "event_id" | "lease_token">,
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc(
      "renew_account_email_outbox_lease",
      {
        p_event_id: event.event_id,
        p_lease_token: event.lease_token,
        p_lease_seconds: CLAIM_LEASE_SECONDS,
      },
    );

    if (error) {
      console.error("Account email lease renewal failed.", {
        code: getErrorCode(error),
      });
      return false;
    }

    return typeof data === "string" && Number.isFinite(Date.parse(data));
  } catch {
    console.error("Account email lease renewal failed unexpectedly.");
    return false;
  }
}

async function failEvent(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  event: Pick<ClaimedEvent, "event_id" | "lease_token">,
  message: string,
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc(
      "fail_account_email_outbox",
      {
        p_event_id: event.event_id,
        p_lease_token: event.lease_token,
        p_sanitized_error: message,
      },
    );

    if (error) {
      console.error("Account email permanent failure could not be recorded.", {
        code: getErrorCode(error),
      });
      return false;
    }

    if (data !== true) {
      console.error("Account email permanent failure was not recorded.");
      return false;
    }

    return true;
  } catch {
    console.error("Account email permanent failure could not be recorded.");
    return false;
  }
}

async function scheduleRetry(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  event: ClaimedEvent,
  message: string,
): Promise<boolean> {
  const delaySeconds = Math.min(
    60 * 2 ** Math.min(event.attempt_count - 1, 16),
    MAX_RETRY_SECONDS,
  );

  const nextAttemptAt = new Date(Date.now() + delaySeconds * 1000).toISOString();

  try {
    const { data, error } = await supabase.rpc(
      "retry_account_email_outbox",
      {
        p_event_id: event.event_id,
        p_lease_token: event.lease_token,
        p_next_attempt_at: nextAttemptAt,
        p_sanitized_error: message,
      },
    );

    if (error) {
      console.error("Account email retry could not be scheduled.", {
        code: getErrorCode(error),
      });
      return false;
    }

    if (data !== true) {
      console.error("Account email retry was not scheduled.");
      return false;
    }

    return true;
  } catch {
    console.error("Account email retry could not be scheduled.");
    return false;
  }
}

function classifyFailure(error: unknown): DispatchFailure {
  if (error instanceof DispatchFailure) return error;

  if (error instanceof EmailDeliveryError) {
    return new DispatchFailure(error.message, error.retryable);
  }

  return new DispatchFailure("Email delivery failed unexpectedly.", true);
}

async function deliverEvent(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  event: ClaimedEvent,
): Promise<"sent" | "retry" | "failed" | "lease_lost"> {
  if (!(await renewLease(supabase, event))) return "lease_lost";

  try {
    if (event.notification_type === "account_approved") {
      const setupUrl = await generateSetupUrl(supabase, event.recipient_email);

      if (!(await renewLease(supabase, event))) return "lease_lost";

      await sendApprovalEmail(
        event.recipient_email,
        event.recipient_first_name,
        event.recipient_last_name,
        setupUrl,
      );
    } else {
      await sendRejectionEmail(
        event.recipient_email,
        event.recipient_first_name,
        event.recipient_last_name,
      );
    }
  } catch (error) {
    const failure = classifyFailure(error);
    const canRetry = failure.retryable && event.attempt_count < MAX_ATTEMPTS;

    if (canRetry) {
      return (await scheduleRetry(supabase, event, failure.message))
        ? "retry"
        : "lease_lost";
    }

    const message = failure.retryable
      ? "Maximum email delivery attempts reached."
      : failure.message;

    return (await failEvent(supabase, event, message)) ? "failed" : "lease_lost";
  }

  try {
    const { data, error } = await supabase.rpc(
      "mark_account_email_outbox_sent",
      {
        p_event_id: event.event_id,
        p_lease_token: event.lease_token,
      },
    );

    if (error) {
      console.error("Delivered account email could not be marked sent.", {
        code: getErrorCode(error),
      });
      return "lease_lost";
    }

    if (data !== true) {
      console.error("Delivered account email was not marked sent.");
      return "lease_lost";
    }

    return "sent";
  } catch {
    console.error("Delivered account email could not be marked sent.");
    return "lease_lost";
  }
}

async function processClaimedEvent(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  rawEvent: unknown,
): Promise<"sent" | "retry" | "failed" | "lease_lost"> {
  const identity = getIdentity(rawEvent);

  if (!identity) {
    console.error("Claimed account email event has no valid lease identity.");
    return "lease_lost";
  }

  if (!validateEvent(rawEvent)) {
    return (await failEvent(
      supabase,
      identity,
      "Invalid account email outbox event data.",
    ))
      ? "failed"
      : "lease_lost";
  }

  return deliverEvent(supabase, rawEvent);
}

export async function dispatchAccountEmailOutbox(): Promise<DispatchSummary> {
  const supabase = getSupabaseAdminClient();

  const summary: DispatchSummary = {
    claimed: 0,
    sent: 0,
    retryScheduled: 0,
    permanentlyFailed: 0,
    leaseLost: 0,
  };

  const workerId = randomUUID();
  while (summary.claimed < MAX_EVENTS_PER_RUN) {
    let data: unknown;
    let claimFailed = false;

    try {
      const result = await supabase.rpc("claim_account_email_outbox", {
        p_worker_id: workerId,
        p_limit: 1,
        p_lease_seconds: CLAIM_LEASE_SECONDS,
      });

      if (result.error) {
        console.error("Account email outbox claim failed.", {
          code: getErrorCode(result.error),
        });
        claimFailed = true;
      } else {
        data = result.data;
      }
    } catch {
      console.error("Account email outbox claim failed unexpectedly.");
      claimFailed = true;
    }

    if (claimFailed) {
      throw new Error("Account email dispatch could not claim work.");
    }

    if (!Array.isArray(data) || data.length > 1) {
      console.error("Account email outbox claim returned an invalid result.");
      throw new Error("Account email dispatch could not claim work.");
    }

    if (data.length === 0) break;

    const rawEvent = data[0];
    summary.claimed += 1;
    let outcome: "sent" | "retry" | "failed" | "lease_lost";
    try {
      outcome = await processClaimedEvent(supabase, rawEvent);
    } catch {
      console.error("Account email event processing failed unexpectedly.");
      outcome = "lease_lost";
    }

    if (outcome === "sent") summary.sent += 1;
    else if (outcome === "retry") summary.retryScheduled += 1;
    else if (outcome === "failed") summary.permanentlyFailed += 1;
    else summary.leaseLost += 1;
  }

  return summary;
}
