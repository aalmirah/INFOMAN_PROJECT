import { authorizeModule } from "@/lib/auth/rights-authorization";
import {
  isSameOriginRequest,
  readJsonRequestBody,
} from "@/lib/user-management/request";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "no-store" };
const PAYMENT_STATUSES = ["all", "active", "inactive"] as const;
type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
type PaymentAction = "delete" | "restore";
type RouteContext = { params: Promise<{ transno: string }> };

type PaymentListRow = {
  transno: string;
  orno: string | null;
  paydate: string | null;
  amount: number | string | null;
  is_deleted: boolean | null;
  stamp: string | null;
  sale_total: number | string | null;
  total_payments: number | string | null;
  balance: number | string | null;
  sales_total_unavailable: boolean;
  total_payments_unavailable: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: NO_STORE });
}

function isPaymentStatus(value: string): value is PaymentStatus {
  return PAYMENT_STATUSES.some((status) => status === value);
}

function parseDecimal(value: unknown): string | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  const text = String(value).trim();
  return /^-?\d+(?:\.\d+)?$/.test(text) ? text : null;
}

function isPaymentListRow(value: unknown): value is PaymentListRow {
  return isRecord(value) &&
    typeof value.transno === "string" &&
    (typeof value.orno === "string" || value.orno === null) &&
    (typeof value.paydate === "string" || value.paydate === null) &&
    (typeof value.amount === "number" ||
      typeof value.amount === "string" ||
      value.amount === null) &&
    (typeof value.is_deleted === "boolean" || value.is_deleted === null) &&
    (typeof value.stamp === "string" || value.stamp === null) &&
    (typeof value.sale_total === "number" ||
      typeof value.sale_total === "string" ||
      value.sale_total === null) &&
    (typeof value.total_payments === "number" ||
      typeof value.total_payments === "string" ||
      value.total_payments === null) &&
    (typeof value.balance === "number" ||
      typeof value.balance === "string" ||
      value.balance === null) &&
    typeof value.sales_total_unavailable === "boolean" &&
    typeof value.total_payments_unavailable === "boolean";
}

function hasExpectedFields(
  value: Record<string, unknown>,
  expected: string[],
): boolean {
  return Object.keys(value).length === expected.length &&
    expected.every((field) => Object.hasOwn(value, field));
}

async function getTransactionNumber(
  context: RouteContext,
): Promise<string | null> {
  const { transno } = await context.params;
  const transactionNumber = transno.trim();
  return /^TR\d{6}$/.test(transactionNumber) ? transactionNumber : null;
}

function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value;
}

function parseOrNo(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const orNo = value.trim();
  return Array.from(orNo).length === 8 ? orNo : null;
}

function parseAmount(value: unknown): string | null {
  const text = typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : typeof value === "string"
      ? value.trim()
      : "";
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match || (!match[2] && !match[3]) || (match[3]?.length ?? 0) > 2) {
    return null;
  }
  const integerDigits = (match[2] || "0").replace(/^0+/, "").length;
  const amount = Number(text);
  if (
    integerDigits > 8 ||
    !Number.isFinite(amount) ||
    Math.abs(amount) > 99999999.99
  ) {
    return null;
  }
  return amount.toFixed(2);
}

function actorNameOrError(name: string): string | Response {
  const actorName = name.trim();
  if (
    !actorName ||
    actorName.toLowerCase() === "authenticator" ||
    Array.from(actorName).length > 30
  ) {
    return errorResponse(
      "Could not verify an audit identity that fits the Payment stamp.",
      503,
    );
  }
  return actorName;
}

function isMissingPaymentRpc(error: { code?: string } | null): boolean {
  return error?.code === "42883" || error?.code === "PGRST202";
}

function paymentQueryError(error: { code?: string } | null): Response {
  console.error("Payment list query failed.", { code: error?.code });
  if (isMissingPaymentRpc(error)) {
    return errorResponse("Payments are not available until the database migration is applied.", 503);
  }
  return errorResponse("Could not load Payments. Please try again.", 502);
}

function mutationError(error: { code?: string } | null): Response {
  console.error("Payment mutation failed.", { code: error?.code });
  if (error?.code === "23505") {
    return errorResponse("That OR No. is already in use.", 409);
  }
  if (error?.code === "23503") {
    return errorResponse("The Sales transaction was not found.", 404);
  }
  if (error?.code === "23514") {
    return errorResponse("Payments can only be added or restored for an active Sales transaction.", 409);
  }
  if (error?.code === "22023") {
    return errorResponse("Invalid Payment fields.", 400);
  }
  if (isMissingPaymentRpc(error)) {
    return errorResponse("Payment recording is not available until the database migration is applied.", 503);
  }
  return errorResponse("Could not save the Payment. Please try again.", 502);
}

async function mutatePayment(
  action: "add" | PaymentAction,
  transactionNumber: string,
  orNo: string,
  payDate: string | null,
  amount: string | null,
  actor: { name: string },
): Promise<Response> {
  const actorName = actorNameOrError(actor.name);
  if (actorName instanceof Response) return actorName;

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_payment_with_actor",
      {
        p_action: action,
        p_transno: transactionNumber,
        p_orno: orNo,
        p_paydate: payDate,
        p_amount: amount,
        p_actor_name: actorName,
      },
    );
    if (error) return mutationError(error);
    if (data === false) {
      return errorResponse(
        "The Payment was not found or its status has changed.",
        404,
      );
    }
    if (data !== true) {
      console.error("Payment mutation RPC returned an invalid result.");
      return errorResponse("Could not save the Payment. Please try again.", 502);
    }
    return Response.json(
      { success: true, action, orNo },
      { status: action === "add" ? 201 : 200, headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Payment mutation service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Payment recording is temporarily unavailable.", 503);
  }
}

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const authorization = await authorizeModule("SALES");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const transactionNumber = await getTransactionNumber(context);
  if (!transactionNumber) {
    return errorResponse("Invalid transaction number.", 400);
  }

  const isAdmin = authorization.actor.role !== "user";
  const requestedStatus = new URL(request.url).searchParams.get("status") ??
    (isAdmin ? "all" : "active");
  if (!isPaymentStatus(requestedStatus)) {
    return errorResponse("Invalid Payment filter.", 400);
  }
  if (!isAdmin && requestedStatus !== "active") {
    return errorResponse("Only active Payments are available to your account.", 403);
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "salespayment_list_with_totals",
      {
        p_transno: transactionNumber,
        p_status: requestedStatus,
        p_include_inactive_sale: isAdmin,
      },
    );
    if (error || !Array.isArray(data)) {
      return paymentQueryError(error);
    }
    if (data.length === 0 || !data.every(isPaymentListRow)) {
      if (data.length === 0) {
        return errorResponse("Sales transaction not found.", 404);
      }
      console.error("Payment list RPC returned invalid rows.");
      return errorResponse("Could not load Payments. Please try again.", 502);
    }

    const rows = data as PaymentListRow[];
    const summary = rows[0];
    if (
      rows.some((row) =>
        row.transno !== transactionNumber ||
        row.sale_total !== summary.sale_total ||
        row.total_payments !== summary.total_payments ||
        row.balance !== summary.balance ||
        row.sales_total_unavailable !== summary.sales_total_unavailable ||
        row.total_payments_unavailable !== summary.total_payments_unavailable
      )
    ) {
      console.error("Payment list RPC returned inconsistent totals.");
      return errorResponse("Could not load Payments. Please try again.", 502);
    }
    const salesTotalUnavailable = summary.sales_total_unavailable;
    const totalPaymentsUnavailable = summary.total_payments_unavailable;
    const balanceUnavailable =
      salesTotalUnavailable || totalPaymentsUnavailable;
    const totalPayments = totalPaymentsUnavailable
      ? null
      : parseDecimal(summary.total_payments);
    const salesTotal = salesTotalUnavailable
      ? null
      : parseDecimal(summary.sale_total);
    const balance = balanceUnavailable
      ? null
      : parseDecimal(summary.balance);
    if (
      salesTotalUnavailable !== (summary.sale_total === null) ||
      totalPaymentsUnavailable !== (summary.total_payments === null) ||
      balanceUnavailable !== (summary.balance === null) ||
      (!salesTotalUnavailable && salesTotal === null) ||
      (!totalPaymentsUnavailable && totalPayments === null) ||
      (!balanceUnavailable && balance === null)
    ) {
      console.error("Payment list RPC returned invalid totals.");
      return errorResponse("Could not load Payments. Please try again.", 502);
    }

    const payments: Record<string, unknown>[] = [];
    for (const row of rows) {
      if (row.orno === null) {
        if (
          row.paydate !== null ||
          row.amount !== null ||
          row.is_deleted !== null ||
          row.stamp !== null
        ) {
          console.error("Payment list RPC returned an invalid empty-row sentinel.");
          return errorResponse("Could not load Payments. Please try again.", 502);
        }
        continue;
      }
      const amount = row.amount === null ? null : parseDecimal(row.amount);
      if (
        (row.paydate !== null && !isValidISODate(row.paydate)) ||
        (row.amount !== null && amount === null) ||
        typeof row.is_deleted !== "boolean" ||
        (!isAdmin && row.is_deleted)
      ) {
        console.error("Payment list RPC returned invalid Payment values.");
        return errorResponse("Could not load Payments. Please try again.", 502);
      }
      const payment: Record<string, unknown> = {
        orNo: row.orno,
        payDate: row.paydate,
        amount,
      };
      if (isAdmin) {
        payment.status = row.is_deleted ? "Inactive" : "Active";
        payment.stamp = row.stamp;
      }
      payments.push(payment);
    }

    return Response.json(
      {
        transNo: transactionNumber,
        payments,
        salesTotal,
        totalPayments,
        balance,
        salesTotalUnavailable,
        totalPaymentsUnavailable,
        balanceUnavailable,
        status: requestedStatus,
        permissions: {
          canMutate: isAdmin,
          canRestore: isAdmin,
        },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Payment list service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Payments are temporarily unavailable.", 503);
  }
}

export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Payment request origin is not allowed.", 403);
  }
  const authorization = await authorizeModule("SALES");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  if (authorization.actor.role === "user") {
    return errorResponse("Only Admins and Superadmins can record Payments.", 403);
  }
  const transactionNumber = await getTransactionNumber(context);
  if (!transactionNumber) return errorResponse("Invalid transaction number.", 400);

  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    !hasExpectedFields(body, ["orNo", "payDate", "amount"])
  ) {
    return errorResponse("Enter OR No., Pay Date, and Amount only.", 400);
  }
  const orNo = parseOrNo(body.orNo);
  const payDate = typeof body.payDate === "string" ? body.payDate.trim() : "";
  const amount = parseAmount(body.amount);
  if (!orNo) return errorResponse("OR No. must contain exactly 8 characters.", 400);
  if (!isValidISODate(payDate)) return errorResponse("Enter a valid Pay Date.", 400);
  if (amount === null) {
    return errorResponse("Amount must fit numeric(10,2).", 400);
  }

  return mutatePayment(
    "add",
    transactionNumber,
    orNo,
    payDate,
    amount,
    authorization.actor,
  );
}

export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Payment request origin is not allowed.", 403);
  }
  const authorization = await authorizeModule("SALES");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  if (authorization.actor.role === "user") {
    return errorResponse("Only Admins and Superadmins can change Payment status.", 403);
  }

  const transactionNumber = await getTransactionNumber(context);
  if (!transactionNumber) return errorResponse("Invalid transaction number.", 400);
  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    typeof body.action !== "string" ||
    (body.action !== "delete" && body.action !== "restore")
  ) {
    return errorResponse("Unsupported Payment action.", 400);
  }
  const action = body.action as PaymentAction;
  if (!hasExpectedFields(body, ["action", "orNo"])) {
    return errorResponse("Enter an action and OR No. only.", 400);
  }
  const orNo = parseOrNo(body.orNo);
  if (!orNo) return errorResponse("OR No. must contain exactly 8 characters.", 400);

  return mutatePayment(
    action,
    transactionNumber,
    orNo,
    null,
    null,
    authorization.actor,
  );
}
