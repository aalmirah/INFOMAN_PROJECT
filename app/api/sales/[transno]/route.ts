import {
  authorizeRight,
} from "@/lib/auth/rights-authorization";
import {
  isSameOriginRequest,
  readJsonRequestBody,
} from "@/lib/user-management/request";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "no-store" };
type RouteContext = { params: Promise<{ transno: string }> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: NO_STORE });
}

function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value;
}

async function getTransactionNumber(
  context: RouteContext,
): Promise<string | null> {
  const { transno } = await context.params;
  const transactionNumber = transno.trim();
  return /^TR\d{6}$/.test(transactionNumber) ? transactionNumber : null;
}

function isHeader(value: unknown): value is {
  transno: string;
  salesdate: string;
  custno: string;
  empno: string;
  is_deleted: boolean;
} {
  return isRecord(value) &&
    typeof value.transno === "string" &&
    typeof value.salesdate === "string" &&
    typeof value.custno === "string" &&
    typeof value.empno === "string" &&
    typeof value.is_deleted === "boolean";
}

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  const authorization = await authorizeRight("sales.sale_edit");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const transactionNumber = await getTransactionNumber(context);
  if (!transactionNumber) return errorResponse("Invalid transaction number.", 400);

  try {
    const { data, error } = await getSupabaseAdminClient()
      .from("sales")
      .select("transno,salesdate,custno,empno,is_deleted")
      .eq("transno", transactionNumber)
      .maybeSingle();
    if (error) {
      console.error("Sales header lookup failed.", { code: error.code });
      return errorResponse("Could not load the Sales Header. Please try again.", 502);
    }
    if (!isHeader(data) || data.is_deleted) {
      return errorResponse("Active Sales transaction not found.", 404);
    }
    return Response.json(
      {
        transNo: data.transno,
        salesDate: data.salesdate,
        custNo: data.custno,
        empNo: data.empno,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Sales header lookup service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Sales Header is temporarily unavailable.", 503);
  }
}

export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Sales Header request origin is not allowed.", 403);
  }
  const transactionNumber = await getTransactionNumber(context);
  if (!transactionNumber) return errorResponse("Invalid transaction number.", 400);
  const body = await readJsonRequestBody(request);
  if (!isRecord(body) || typeof body.action !== "string") {
    return errorResponse("Invalid Sales Header action.", 400);
  }

  const action = body.action;
  if (action !== "edit" && action !== "delete" && action !== "restore") {
    return errorResponse("Unsupported Sales Header action.", 400);
  }
  const authorization = await authorizeRight(
    action === "edit" ? "sales.sale_edit" : "sales.sale_delete",
  );
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  if (
    action === "restore" &&
    authorization.actor.role !== "admin" &&
    authorization.actor.role !== "superadmin"
  ) {
    return errorResponse("Only Admins can restore Sales transactions.", 403);
  }
  const actorName = authorization.actor.name.trim();
  if (!actorName || actorName.toLowerCase() === "authenticator") {
    return errorResponse("Could not verify the authenticated Sales identity.", 503);
  }

  let salesDate: string | null = null;
  let custNo: string | null = null;
  let empNo: string | null = null;
  if (action === "edit") {
    if (
      Object.keys(body).length !== 4 ||
      !["action", "salesDate", "custNo", "empNo"].every((key) =>
        Object.hasOwn(body, key)
      ) ||
      typeof body.salesDate !== "string" ||
      typeof body.custNo !== "string" ||
      typeof body.empNo !== "string"
    ) {
      return errorResponse("Enter Sales Date, Customer, and Employee only.", 400);
    }
    salesDate = body.salesDate.trim();
    custNo = body.custNo.trim();
    empNo = body.empNo.trim();
    if (
      !isValidISODate(salesDate) ||
      !custNo ||
      custNo.length > 5 ||
      !empNo ||
      empNo.length > 5
    ) {
      return errorResponse("Enter a valid Sales Date, Customer, and Employee.", 400);
    }
  } else if (
    Object.keys(body).length !== 1 ||
    !Object.hasOwn(body, "action")
  ) {
    return errorResponse("Delete and Restore accept the action only.", 400);
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_sales_header_with_actor",
      {
        p_action: action,
        p_transno: transactionNumber,
        p_salesdate: salesDate,
        p_custno: custNo,
        p_empno: empNo,
        p_auth_user_id: authorization.actor.authUserId,
        p_actor_name: actorName,
      },
    );
    if (error) {
      console.error("Sales Header mutation failed.", { code: error.code });
      if (
        action === "delete" &&
        (error.code === "P0001" || error.code === "23514") &&
        /cannot delete sales row|active related record/i.test(error.message ?? "")
      ) {
        return errorResponse(
          "This sale cannot be deleted while active Sales Details or Payments exist. Deactivate the related records first.",
          409,
        );
      }
      if (error.code === "23503") {
        return errorResponse("Choose an active customer and employee.", 409);
      }
      if (error.code === "22023") {
        return errorResponse("Enter valid Sales Header fields.", 400);
      }
      return errorResponse("Could not save the Sales Header. Please try again.", 502);
    }
    if (data !== true) {
      return errorResponse("The Sales transaction was not found or is no longer in that state.", 404);
    }
    return Response.json(
      { success: true, action, transNo: transactionNumber },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Sales Header mutation service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not save the Sales Header. Please try again.", 503);
  }
}
