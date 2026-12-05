import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { randomUUID, timingSafeEqual } from "node:crypto";
import vm from "node:vm";
import ts from "typescript";

const eventId = "33333333-3333-4333-8333-333333333333";
const profileId = "22222222-2222-4222-8222-222222222222";
const leaseToken = "44444444-4444-4444-8444-444444444444";

class MockEmailDeliveryError extends Error {
  constructor(message, retryable) {
    super(message);
    this.retryable = retryable;
  }
}

function compile(path, dependencies, context = {}) {
  const source = fs.readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require: (name) => {
      if (!Object.hasOwn(dependencies, name)) {
        throw new Error(`Unexpected dependency: ${name}`);
      }
      return dependencies[name];
    },
    ...context,
  });
  return exports;
}

function claimedEvent(overrides = {}) {
  return {
    event_id: eventId,
    profile_id: profileId,
    profile_id_snapshot: profileId,
    notification_type: "account_approved",
    recipient_email: "recipient@example.invalid",
    recipient_first_name: "Test",
    recipient_last_name: "Person",
    status: "sending",
    attempt_count: 1,
    lease_token: leaseToken,
    lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
    ...overrides,
  };
}

function batchEvents(count) {
  return Array.from({ length: count }, (_, index) => {
    const sequence = String(index + 1).padStart(12, "0");
    return claimedEvent({
      event_id: `66666666-6666-4666-8666-${sequence}`,
      lease_token: `77777777-7777-4777-8777-${sequence}`,
      notification_type: index % 2 === 0
        ? "account_approved"
        : "account_rejected",
      recipient_email: `recipient-${index + 1}@example.invalid`,
    });
  });
}

function setupDispatcher({
  events = [claimedEvent()],
  sendError = null,
  sendErrorByEmail = {},
  linkError = null,
  finalizeResult = true,
  reclaimedLeaseToken = null,
  claimError = null,
  claimErrorOnCall = 1,
  invalidClaimResult = undefined,
} = {}) {
  const calls = [];
  const approvalEmails = [];
  const rejectionEmails = [];
  const generatedEmails = [];
  const deliveryOrder = [];
  const deliveryAttempts = [];
  const pending = [...events];
  let claimCount = 0;
  const supabase = {
    auth: {
      admin: {
        async generateLink(options) {
          generatedEmails.push(options.email);
          if (linkError) return { data: null, error: linkError };
          return {
            data: { properties: { hashed_token: "one-time-recovery-token" } },
            error: null,
          };
        },
      },
    },
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === "claim_account_email_outbox") {
        claimCount += 1;
        if (claimError && claimCount === claimErrorOnCall) {
          return { data: null, error: claimError };
        }
        if (invalidClaimResult !== undefined) {
          return { data: invalidClaimResult, error: null };
        }
        const batch = pending.splice(0, args.p_limit);
        if (reclaimedLeaseToken) {
          return {
            data: batch.map((event) => ({
              ...event,
              status: "sending",
              attempt_count: event.attempt_count + 1,
              lease_token: reclaimedLeaseToken,
              lease_expires_at: new Date(Date.now() + 120_000).toISOString(),
            })),
            error: null,
          };
        }
        return { data: batch, error: null };
      }
      if (name === "renew_account_email_outbox_lease") {
        return { data: new Date(Date.now() + 120_000).toISOString(), error: null };
      }
      if (name === "mark_account_email_outbox_sent") {
        deliveryOrder.push("mark-sent");
        return { data: finalizeResult, error: null };
      }
      if (name === "retry_account_email_outbox") {
        deliveryOrder.push("retry");
        return { data: finalizeResult, error: null };
      }
      if (name === "fail_account_email_outbox") {
        deliveryOrder.push("fail");
        return { data: finalizeResult, error: null };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
  };
  const dispatcher = compile("../lib/email/account-email-dispatcher.ts", {
    "server-only": {},
    "node:crypto": { randomUUID },
    "@/lib/supabase/admin": { getSupabaseAdminClient: () => supabase },
    "@/lib/email/approval-email": {
      EmailDeliveryError: MockEmailDeliveryError,
      async sendApprovalEmail(...args) {
        approvalEmails.push(args);
        deliveryAttempts.push(args[0]);
        deliveryOrder.push("approval");
        if (sendErrorByEmail[args[0]]) throw sendErrorByEmail[args[0]];
        if (sendError) throw sendError;
      },
      async sendRejectionEmail(...args) {
        rejectionEmails.push(args);
        deliveryAttempts.push(args[0]);
        deliveryOrder.push("rejection");
        if (sendErrorByEmail[args[0]]) throw sendErrorByEmail[args[0]];
        if (sendError) throw sendError;
      },
    },
  }, {
    process: {
      env: { APPROVAL_EMAIL_APP_BASE_URL: "https://erp.example.invalid" },
    },
    URL,
    console: { error() {} },
  });

  return {
    calls,
    approvalEmails,
    rejectionEmails,
    generatedEmails,
    deliveryOrder,
    deliveryAttempts,
    pending,
    dispatch: dispatcher.dispatchAccountEmailOutbox,
  };
}

test("Approval delivery generates and sends a recovery setup link before marking sent", async () => {
  const action = setupDispatcher();
  const summary = await action.dispatch();

  assert.deepEqual({ ...summary }, {
    claimed: 1,
    sent: 1,
    retryScheduled: 0,
    permanentlyFailed: 0,
    leaseLost: 0,
  });
  assert.deepEqual(action.generatedEmails, ["recipient@example.invalid"]);
  assert.equal(action.approvalEmails.length, 1);
  const setupUrl = new URL(action.approvalEmails[0][3]);
  assert.equal(setupUrl.origin, "https://erp.example.invalid");
  assert.equal(setupUrl.pathname, "/auth/callback");
  assert.equal(setupUrl.searchParams.get("type"), "recovery");
  assert.equal(setupUrl.searchParams.get("next"), "/reset-password/confirm");
  assert.equal(setupUrl.searchParams.get("token_hash"), "one-time-recovery-token");
  const sentCall = action.calls.find(({ name }) =>
    name === "mark_account_email_outbox_sent",
  );
  assert.ok(sentCall);
  assert.equal(sentCall.args.p_lease_token, leaseToken);
  assert.deepEqual(action.deliveryOrder, ["approval", "mark-sent"]);
});

test("Multiple queued approval and rejection events are processed sequentially", async () => {
  const events = batchEvents(4);
  const action = setupDispatcher({ events });
  const summary = await action.dispatch();

  assert.deepEqual({ ...summary }, {
    claimed: 4,
    sent: 4,
    retryScheduled: 0,
    permanentlyFailed: 0,
    leaseLost: 0,
  });
  assert.deepEqual(action.deliveryAttempts, events.map((event) => event.recipient_email));
  const claimCalls = action.calls.filter(({ name }) =>
    name === "claim_account_email_outbox",
  );
  assert.equal(claimCalls.length, events.length + 1);
  assert.ok(claimCalls.every(({ args }) => args.p_limit === 1));
  assert.deepEqual(
    action.calls
      .filter(({ name }) => name === "mark_account_email_outbox_sent")
      .map(({ args }) => args.p_event_id),
    events.map((event) => event.event_id),
  );
  for (const event of events) {
    const finalizedAt = action.calls.findIndex(({ name, args }) =>
      name === "mark_account_email_outbox_sent" &&
      args.p_event_id === event.event_id,
    );
    const nextClaimAt = action.calls.findIndex(
      (call, index) =>
        index > finalizedAt && call.name === "claim_account_email_outbox",
    );
    assert.ok(finalizedAt >= 0);
    assert.ok(nextClaimAt > finalizedAt);
  }
});

test("A dispatcher invocation claims no more than 60 events", async () => {
  const action = setupDispatcher({ events: batchEvents(61) });
  const summary = await action.dispatch();
  const claimCalls = action.calls.filter(({ name }) =>
    name === "claim_account_email_outbox",
  );

  assert.equal(summary.claimed, 60);
  assert.equal(summary.sent, 60);
  assert.equal(action.deliveryAttempts.length, 60);
  assert.equal(action.pending.length, 1);
  assert.equal(claimCalls.length, 60);
  assert.ok(claimCalls.every(({ args }) => args.p_limit === 1));
});

test("One failed delivery does not stop remaining events and summary tracks outcomes", async () => {
  const events = batchEvents(4);
  const action = setupDispatcher({
    events,
    sendErrorByEmail: {
      [events[0].recipient_email]: new MockEmailDeliveryError(
        "Temporary delivery failure.",
        true,
      ),
      [events[1].recipient_email]: new MockEmailDeliveryError(
        "Permanent delivery failure.",
        false,
      ),
    },
  });
  const summary = await action.dispatch();

  assert.deepEqual({ ...summary }, {
    claimed: 4,
    sent: 2,
    retryScheduled: 1,
    permanentlyFailed: 1,
    leaseLost: 0,
  });
  assert.deepEqual(action.deliveryAttempts, events.map((event) => event.recipient_email));
  assert.deepEqual(
    action.calls
      .filter(({ name }) => [
        "retry_account_email_outbox",
        "fail_account_email_outbox",
        "mark_account_email_outbox_sent",
      ].includes(name))
      .map(({ name, args }) => [name, args.p_event_id]),
    [
      ["retry_account_email_outbox", events[0].event_id],
      ["fail_account_email_outbox", events[1].event_id],
      ["mark_account_email_outbox_sent", events[2].event_id],
      ["mark_account_email_outbox_sent", events[3].event_id],
    ],
  );
});

test("An empty queue returns a zero summary after one single-event claim", async () => {
  const action = setupDispatcher({ events: [] });
  const summary = await action.dispatch();
  const claims = action.calls.filter(({ name }) =>
    name === "claim_account_email_outbox",
  );

  assert.deepEqual({ ...summary }, {
    claimed: 0,
    sent: 0,
    retryScheduled: 0,
    permanentlyFailed: 0,
    leaseLost: 0,
  });
  assert.equal(claims.length, 1);
  assert.equal(claims[0].args.p_limit, 1);
  assert.equal(action.deliveryAttempts.length, 0);
});

test("Concurrent invocations receive distinct event claims", async () => {
  const events = batchEvents(61);
  const action = setupDispatcher({ events });
  const summaries = await Promise.all([
    action.dispatch(),
    action.dispatch(),
  ]);
  const claims = action.calls.filter(({ name }) =>
    name === "claim_account_email_outbox",
  );

  assert.equal(summaries.reduce((total, summary) => total + summary.sent, 0), 61);
  assert.ok(summaries.every((summary) =>
    summary.claimed > 0 && summary.claimed <= 60,
  ));
  assert.equal(action.deliveryAttempts.length, 61);
  assert.equal(new Set(action.deliveryAttempts).size, 61);
  assert.ok(claims.length === 62 || claims.length === 63);
  assert.equal(new Set(claims.map(({ args }) => args.p_worker_id)).size, 2);
  assert.ok(claims.every(({ args }) => args.p_limit === 1));
});

test("Claim failures and invalid claim results are surfaced", async () => {
  const failedClaim = setupDispatcher({
    events: [claimedEvent(), claimedEvent({
      event_id: "88888888-8888-4888-8888-888888888888",
      lease_token: "99999999-9999-4999-8999-999999999999",
      recipient_email: "next@example.invalid",
    })],
    claimError: { code: "NETWORK_ERROR" },
    claimErrorOnCall: 2,
  });
  await assert.rejects(
    failedClaim.dispatch(),
    /Account email dispatch could not claim work/,
  );
  assert.deepEqual(failedClaim.deliveryAttempts, ["recipient@example.invalid"]);
  assert.equal(
    failedClaim.calls.filter(({ name }) =>
      name === "mark_account_email_outbox_sent",
    ).length,
    1,
  );

  const invalidClaim = setupDispatcher({
    invalidClaimResult: { event_id: eventId },
  });
  await assert.rejects(
    invalidClaim.dispatch(),
    /Account email dispatch could not claim work/,
  );
  assert.equal(invalidClaim.deliveryAttempts.length, 0);
});

test("Rejection delivery uses snapshots when the profile has been deleted", async () => {
  const action = setupDispatcher({
    events: [claimedEvent({
      profile_id: null,
      notification_type: "account_rejected",
    })],
  });
  const summary = await action.dispatch();

  assert.equal(summary.sent, 1);
  assert.deepEqual(action.rejectionEmails, [[
    "recipient@example.invalid",
    "Test",
    "Person",
  ]]);
  assert.equal(action.generatedEmails.length, 0);
});

test("Retryable delivery failure schedules a safe future retry", async () => {
  const action = setupDispatcher({
    sendError: new MockEmailDeliveryError(
      "SMTP delivery is temporarily unavailable.",
      true,
    ),
  });
  const summary = await action.dispatch();
  const retry = action.calls.find(({ name }) => name === "retry_account_email_outbox");

  assert.equal(summary.retryScheduled, 1);
  assert.equal(retry.args.p_event_id, eventId);
  assert.equal(retry.args.p_lease_token, leaseToken);
  assert.ok(Date.parse(retry.args.p_next_attempt_at) > Date.now());
  assert.doesNotMatch(retry.args.p_sanitized_error, /recipient|password|token|secret/i);
});

test("Permanent delivery failure marks the event failed", async () => {
  const action = setupDispatcher({
    sendError: new MockEmailDeliveryError(
      "SMTP permanently rejected the message.",
      false,
    ),
  });
  const summary = await action.dispatch();
  const failed = action.calls.find(({ name }) => name === "fail_account_email_outbox");

  assert.equal(summary.permanentlyFailed, 1);
  assert.equal(failed.args.p_event_id, eventId);
  assert.equal(failed.args.p_lease_token, leaseToken);
  assert.equal(failed.args.p_sanitized_error, "SMTP permanently rejected the message.");
  assert.equal(
    action.calls.some(({ name }) => name === "mark_account_email_outbox_sent"),
    false,
  );
});

test("Invalid and not-yet-provisioned events are never sent", async () => {
  const invalid = setupDispatcher({
    events: [claimedEvent({ notification_type: "unknown" })],
  });
  const invalidSummary = await invalid.dispatch();
  assert.equal(invalidSummary.permanentlyFailed, 1);
  assert.equal(invalid.approvalEmails.length + invalid.rejectionEmails.length, 0);
  assert.equal(
    invalid.calls.find(({ name }) => name === "fail_account_email_outbox")
      .args.p_sanitized_error,
    "Invalid account email outbox event data.",
  );

  const awaiting = setupDispatcher({
    events: [claimedEvent({ status: "awaiting_provisioning" })],
    finalizeResult: false,
  });
  const awaitingSummary = await awaiting.dispatch();
  assert.equal(awaitingSummary.leaseLost, 1);
  assert.equal(awaiting.approvalEmails.length, 0);
  assert.equal(
    awaiting.calls.some(({ name }) => name === "mark_account_email_outbox_sent"),
    false,
  );
});

test("An expired lease is processed only with the token issued by the new claim", async () => {
  const renewedLeaseToken = "55555555-5555-4555-8555-555555555555";
  const action = setupDispatcher({
    events: [claimedEvent({
      status: "sending",
      lease_token: leaseToken,
      lease_expires_at: "2020-01-01T00:00:00.000Z",
    })],
    reclaimedLeaseToken: renewedLeaseToken,
  });
  const summary = await action.dispatch();

  assert.equal(summary.sent, 1);
  const leaseCalls = action.calls.filter(({ name }) =>
    name === "renew_account_email_outbox_lease" ||
    name === "mark_account_email_outbox_sent",
  );
  assert.ok(leaseCalls.length >= 2);
  assert.ok(leaseCalls.every(({ args }) => args.p_lease_token === renewedLeaseToken));
});

function compileDispatcherRoute(secret) {
  let dispatchCalls = 0;
  const route = compile("../app/api/internal/account-email-outbox/route.ts", {
    "node:crypto": { timingSafeEqual },
    "@/lib/email/account-email-dispatcher": {
      dispatchAccountEmailOutbox: async () => {
        dispatchCalls += 1;
        return {
          claimed: 1,
          sent: 1,
          retryScheduled: 0,
          permanentlyFailed: 0,
          leaseLost: 0,
        };
      },
    },
  }, {
    Buffer,
    Response,
    process: { env: { ACCOUNT_EMAIL_DISPATCH_SECRET: secret } },
    console: { error() {} },
  });
  return { route, get dispatchCalls() { return dispatchCalls; } };
}

test("Dispatcher endpoint requires its server-side bearer secret", async () => {
  const action = compileDispatcherRoute("a".repeat(40));
  const denied = await action.route.POST(new Request("https://erp.example.invalid/api/internal/account-email-outbox", {
    method: "POST",
  }));
  assert.equal(denied.status, 401);
  assert.equal(action.dispatchCalls, 0);

  const wrongSecret = await action.route.POST(new Request("https://erp.example.invalid/api/internal/account-email-outbox", {
    method: "POST",
    headers: { authorization: `Bearer ${"b".repeat(40)}` },
  }));
  assert.equal(wrongSecret.status, 401);
  assert.equal(action.dispatchCalls, 0);

  const authorized = await action.route.POST(new Request("https://erp.example.invalid/api/internal/account-email-outbox", {
    method: "POST",
    headers: { authorization: `Bearer ${"a".repeat(40)}` },
  }));
  assert.equal(authorized.status, 200);
  assert.equal(action.dispatchCalls, 1);
});
