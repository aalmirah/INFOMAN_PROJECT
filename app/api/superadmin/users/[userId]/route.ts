import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { dispatchAccountEmailOutbox } from "@/lib/email/account-email-dispatcher";
import {
  isLastActiveSuperadmin,
  LAST_SUPERADMIN_MESSAGE,
} from "@/lib/auth/superadmin";
import { getUserManagementActor } from "@/lib/auth/user-management";
import {
  isSameOriginRequest,
  readJsonRequestBody,
} from "@/lib/user-management/request";
import {
  ensureErpAccount,
  type ErpAccountStatus,
  type ProfileRole,
} from "@/lib/user-management/provision-erp-account";

type RouteContext = {
  params: Promise<{ userId: string }>;
};

const ACTIONS = ["approve", "reject", "promote", "demote"] as const;
type Action = (typeof ACTIONS)[number];

function isAction(value: unknown): value is Action {
  return typeof value === "string" && (ACTIONS as readonly string[]).includes(value);
}

function json(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function syncErpAccount(
  userId: string,
  profileRole: ProfileRole,
  status: ErpAccountStatus,
  isBlocked: boolean | undefined,
  failureMessage: string,
  account?: { firstName: string | null; lastName: string | null },
): Promise<Response | null> {
  try {
    await ensureErpAccount({
      authUserId: userId,
      profileRole,
      status,
      isBlocked,
      firstName: account?.firstName,
      lastName: account?.lastName,
    });
    return null;
  } catch (error) {
    console.error("ERP account synchronization failed.", {
      userId,
      profileRole,
      message: error instanceof Error ? error.message : "Unknown error",
    });
    return json({ error: failureMessage }, 502);
  }
}

async function markApprovalEmailReady(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  eventId: string,
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc(
      "mark_account_approval_email_ready",
      { p_event_id: eventId },
    );
    if (error) {
      console.error("Approval email readiness update failed.", {
        code: error.code,
      });
      return false;
    }
    if (data !== true) {
      console.error("Approval email event was not marked ready.");
      return false;
    }
    return true;
  } catch {
    console.error("Approval email readiness update failed unexpectedly.");
    return false;
  }
}

async function dispatchAccountEmailOutboxSafely(
  notification: "approval" | "rejection",
): Promise<void> {
  try {
    const summary = await dispatchAccountEmailOutbox();
    console.info(`Account ${notification} email dispatch completed.`, {
      claimed: summary.claimed,
      sent: summary.sent,
      retryScheduled: summary.retryScheduled,
      permanentlyFailed: summary.permanentlyFailed,
      leaseLost: summary.leaseLost,
    });
  } catch {
    console.error(`Account ${notification} email dispatch failed.`, {
      message: "The dispatcher could not complete.",
    });
  }
}

async function markApprovalEmailReadyAndDispatch(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  eventId: string,
): Promise<void> {
  if (!(await markApprovalEmailReady(supabase, eventId))) return;
  await dispatchAccountEmailOutboxSafely("approval");
}

export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const result = await getUserManagementActor();
  if (!result.actor) {
    return json({ error: result.error }, result.status);
  }

  if (!isSameOriginRequest(request)) {
    return json({ error: "Request origin is not allowed." }, 403);
  }

  const { userId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    return json({ error: "Invalid user ID." }, 400);
  }

  const body = await readJsonRequestBody(request);
  const action =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>).action
      : undefined;
  if (!isAction(action)) {
    return json(
      { error: "Action must be approve, reject, promote, or demote." },
      400,
    );
  }
  if (
    (action === "promote" || action === "demote") &&
    result.actor.role !== "superadmin"
  ) {
    return json({ error: "Only Superadmins can change account roles." }, 403);
  }

  const supabase = getSupabaseAdminClient();
  const { data: target, error: lookupError } = await supabase
    .from("profiles")
    .select("id, first_name, last_name, email, role, approval_status, is_active, is_blocked, must_change_password")
    .eq("id", userId)
    .maybeSingle();

  if (lookupError) {
    console.error("Superadmin target lookup failed.", { code: lookupError.code });
    return json({ error: "Could not verify the selected user." }, 502);
  }
  if (!target) {
    return json({ error: "User not found." }, 404);
  }

  if (
    target.id === result.actor.id &&
    (action === "approve" || action === "reject")
  ) {
    return json({ error: "You cannot change your own account." }, 403);
  }

  if (target.role === "superadmin") {
    if (action !== "demote") {
      return json(
        { error: "Superadmin accounts can only be demoted to Admin." },
        403,
      );
    }
    const isLast = await isLastActiveSuperadmin(target.id);
    if (isLast === null) {
      return json({ error: "Could not verify Superadmin safety. Action blocked." }, 503);
    }
    if (isLast) {
      return json({ error: LAST_SUPERADMIN_MESSAGE }, 409);
    }
  }

  if (action === "approve") {
    if (target.role !== "user") {
      return json({ error: "Only pending User accounts can be approved." }, 409);
    }
    if (target.approval_status === "approved") {
      if (!target.is_active || target.is_blocked) {
        return json({ error: "Only active, unblocked accounts can be approved." }, 409);
      }
      const syncError = await syncErpAccount(
        userId,
        "user",
        "Active",
        undefined,
        "The account is approved, but its ERP account could not be synchronized. Contact an administrator.",
        { firstName: target.first_name, lastName: target.last_name },
      );
      if (syncError) return syncError;

      const { data: pendingEvent, error: eventLookupError } = await supabase
        .from("account_email_outbox")
        .select("event_id")
        .eq("profile_id_snapshot", userId)
        .eq("profile_id", userId)
        .eq("notification_type", "account_approved")
        .eq("status", "awaiting_provisioning")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (eventLookupError) {
        console.error("Approval email retry lookup failed.", {
          code: eventLookupError.code,
        });
      } else if (typeof pendingEvent?.event_id === "string") {
        await markApprovalEmailReadyAndDispatch(supabase, pendingEvent.event_id);
      }

      return json({
        success: true,
        message: "Account is approved and its ERP account is synchronized.",
      });
    }

    const { data: eventId, error } = await supabase.rpc(
      "approve_pending_user_with_email",
      {
        p_actor_auth_user_id: result.actor.id,
        p_target_auth_user_id: userId,
      },
    );
    if (error) {
      console.error("Approve failed.", { code: error.code });
      return json({ error: "Could not approve this account. Please try again." }, 502);
    }
    if (typeof eventId !== "string" || eventId.length === 0) {
      return json({ error: "This account is no longer pending approval." }, 409);
    }
    const syncError = await syncErpAccount(
      userId,
      "user",
      "Active",
      undefined,
      "The account was approved, but ERP account provisioning failed. Please retry or contact an administrator.",
      { firstName: target.first_name, lastName: target.last_name },
    );
    if (syncError) return syncError;
    await markApprovalEmailReadyAndDispatch(supabase, eventId);
    return json({ success: true, message: "Account approved." });
  }

  if (action === "reject") {
    if (target.role !== "user" || target.approval_status !== "pending") {
      return json({ error: "Only pending accounts can be rejected." }, 409);
    }
    const { data: eventId, error } = await supabase.rpc(
      "reject_pending_user_with_email",
      {
        p_actor_auth_user_id: result.actor.id,
        p_target_auth_user_id: userId,
      },
    );
    if (error) {
      console.error("Reject failed.", { code: error.code });
      return json({ error: "Could not reject this account. Please try again." }, 502);
    }
    if (typeof eventId !== "string" || eventId.length === 0) {
      return json({ error: "Only pending accounts can be rejected." }, 409);
    }
    await dispatchAccountEmailOutboxSafely("rejection");
    return json({
      success: true,
      message: "Account rejected. A rejection notification was queued for delivery.",
    });
  }

  const promoting = action === "promote";
  const demotingSuperadmin = action === "demote" && target.role === "superadmin";
  const previousRole = promoting
    ? "user"
    : demotingSuperadmin
      ? "superadmin"
      : "admin";
  const nextRole = promoting || demotingSuperadmin ? "admin" : "user";
  const { data, error } = await supabase
    .from("profiles")
    .update({ role: nextRole })
    .eq("id", userId)
    .eq("role", previousRole)
    .eq("approval_status", "approved")
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("Role change failed.", { code: error.code });
    return json({ error: "Could not change this role. Please try again." }, 502);
  }
  if (!data) {
    return json(
      {
        error: promoting
          ? "Only approved Users can be promoted to Admin."
          : demotingSuperadmin
            ? "Only approved Superadmins can be demoted to Admin."
            : "Only Admins can be demoted to User.",
      },
      409,
    );
  }
  const erpStatus =
    target.is_active === true && target.is_blocked === false
      ? "Active"
      : "Inactive";
  const syncError = await syncErpAccount(
    userId,
    nextRole,
    erpStatus,
    target.is_blocked,
    "The profile role was changed, but ERP account synchronization failed. Contact an administrator.",
    { firstName: target.first_name, lastName: target.last_name },
  );
  if (syncError) {
    const { data: restoredProfile, error: rollbackError } = await supabase
      .from("profiles")
      .update({ role: previousRole })
      .eq("id", userId)
      .eq("role", nextRole)
      .eq("approval_status", "approved")
      .select("id")
      .maybeSingle();

    if (rollbackError || !restoredProfile) {
      console.error("Role-change profile rollback failed.", {
        code: rollbackError?.code,
        profileFound: Boolean(restoredProfile),
      });
    } else {
      const erpRollbackError = await syncErpAccount(
        userId,
        previousRole,
        erpStatus,
        target.is_blocked,
        "ERP role rollback failed.",
        { firstName: target.first_name, lastName: target.last_name },
      );
      if (erpRollbackError) {
        console.error("Role-change ERP rollback could not be verified.", {
          userId,
        });
      }
    }

    return json({
      error: "ERP synchronization failed; the prior profile role was restored where possible. If access remains unavailable, have another Superadmin retry the account edit.",
    }, 502);
  }
  return json({
    success: true,
    message: promoting
      ? "User promoted to Admin."
      : demotingSuperadmin
        ? "Superadmin demoted to Admin."
        : "Admin demoted to User.",
  });
}
