import {
  authorizeModule,
  authorizeRight,
  hasGrantedRight,
} from "@/lib/auth/rights-authorization";
import {
  isSameOriginRequest,
  readJsonRequestBody,
} from "@/lib/user-management/request";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "no-store" };
const SALES_STATUSES = ["all", "active", "inactive"] as const;

type SalesStatus = (typeof SALES_STATUSES)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSalesStatus(value: string): value is SalesStatus {
  return SALES_STATUSES.some((status) => status === value);
}

function isSafeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function sanitizeSearch(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} .&/'-]/gu, " ")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 100);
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

function parseSaleInput(value: Record<string, unknown>): {
  transNo: string;
  salesDate: string;
  custNo: string;
  empNo: string;
} | null {
  const expectedFields = ["transNo", "salesDate", "custNo", "empNo"];
  if (
    Object.keys(value).length !== expectedFields.length ||
    !expectedFields.every((field) => Object.hasOwn(value, field)) ||
    typeof value.transNo !== "string" ||
    typeof value.salesDate !== "string" ||
    typeof value.custNo !== "string" ||
    typeof value.empNo !== "string"
  ) {
    return null;
  }

  const transNo = value.transNo.trim();
  const salesDate = value.salesDate.trim();
  const custNo = value.custNo.trim();
  const empNo = value.empNo.trim();
  if (
    !/^TR\d{6}$/.test(transNo) ||
    !isValidISODate(salesDate) ||
    !custNo ||
    custNo.length > 5 ||
    !empNo ||
    empNo.length > 5
  ) {
    return null;
  }

  return { transNo, salesDate, custNo, empNo };
}

export async function GET(request: Request): Promise<Response> {
  const authorization = await authorizeModule("SALES");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const url = new URL(request.url);
  const search = sanitizeSearch(url.searchParams.get("search") ?? "");
  const defaultStatus = authorization.actor.role === "user" ? "active" : "all";
  const requestedStatus = url.searchParams.get("status") ?? defaultStatus;

  if (!isSalesStatus(requestedStatus)) {
    return errorResponse("Invalid sales list filter.", 400);
  }
  if (authorization.actor.role === "user" && requestedStatus !== "active") {
    return errorResponse("Only active sales are available to your account.", 403);
  }

  try {
    const supabase = getSupabaseAdminClient();
    const { data: sales, error: salesError } = await supabase.rpc(
      "sales_list_with_totals",
      { p_search: search, p_status: requestedStatus },
    );
    if (salesError || !Array.isArray(sales)) {
      console.error("Sales list query failed.", {
        code: salesError?.code,
        validData: Array.isArray(sales),
      });
      return errorResponse("Could not load sales. Please try again.", 502);
    }

    const isAdmin = authorization.actor.role !== "user";
    const statusCounts = isAdmin
      ? await Promise.all([
        supabase.from("sales").select("transno", { count: "exact", head: true }),
        supabase.from("sales").select("transno", { count: "exact", head: true })
          .eq("is_deleted", false),
        supabase.from("sales").select("transno", { count: "exact", head: true })
          .eq("is_deleted", true),
      ])
      : null;

    if (
      statusCounts &&
      (
        statusCounts.some((result) => result.error) ||
        !statusCounts.every((result) => isSafeCount(result.count))
      )
    ) {
      console.error("Sales status counts query failed.", {
        all: statusCounts[0].error?.code,
        active: statusCounts[1].error?.code,
        inactive: statusCounts[2].error?.code,
      });
      return errorResponse("Could not load sales status counts.", 502);
    }

    const normalizedSales = sales.map((row) => {
      const validTotal = isRecord(row) &&
        (
          row.total === null ||
          (
            (typeof row.total === "number" || typeof row.total === "string") &&
            Number.isFinite(Number(row.total))
          )
        );
      if (
        !isRecord(row) ||
        typeof row.transno !== "string" ||
        (typeof row.salesdate !== "string" && row.salesdate !== null) ||
        typeof row.custname !== "string" ||
        typeof row.employeename !== "string" ||
        !validTotal ||
        (isAdmin && (
          typeof row.is_deleted !== "boolean" ||
          (typeof row.stamp !== "string" && row.stamp !== null)
        ))
      ) {
        return null;
      }

      const sale: Record<string, unknown> = {
        transNo: row.transno,
        salesDate: row.salesdate ?? "",
        customerName: row.custname,
        employeeName: row.employeename,
        total: row.total === null ? null : Number(row.total),
        totalUnavailable: row.total === null,
      };
      if (isAdmin) {
        sale.is_deleted = row.is_deleted;
        sale.stamp = row.stamp;
      }
      return sale;
    });

    if (normalizedSales.some((sale) => sale === null)) {
      console.error("Sales list RPC returned invalid rows.");
      return errorResponse("Could not load sales. Please try again.", 502);
    }

    return Response.json(
      {
        sales: normalizedSales,
        status: requestedStatus,
        statusCounts: statusCounts
          ? {
            all: statusCounts[0].count,
            active: statusCounts[1].count,
            inactive: statusCounts[2].count,
          }
          : null,
        permissions: {
          showAdminColumns: isAdmin,
          canAdd: hasGrantedRight(authorization.rights, "sales.sale_add"),
          canEdit: hasGrantedRight(authorization.rights, "sales.sale_edit"),
          canDelete: hasGrantedRight(authorization.rights, "sales.sale_delete"),
          canViewDetails: hasGrantedRight(
            authorization.rights,
            "sales.sale_detail_view",
          ),
        },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Sales list service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Sales list is temporarily unavailable.", 503);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Sale creation request origin is not allowed.", 403);
  }

  const authorization = await authorizeRight("sales.sale_add");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  const actorName = authorization.actor.name.trim();
  if (!actorName || actorName.toLowerCase() === "authenticator") {
    return errorResponse("Could not verify the authenticated Sales identity.", 503);
  }

  const body = await readJsonRequestBody(request);
  if (!isRecord(body)) {
    return errorResponse("Invalid sale fields.", 400);
  }
  const sale = parseSaleInput(body);
  if (!sale) {
    return errorResponse(
      "Transaction No., Sales Date, Customer, and Employee are required and must be valid.",
      400,
    );
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_sale_with_actor",
      {
        p_transno: sale.transNo,
        p_salesdate: sale.salesDate,
        p_custno: sale.custNo,
        p_empno: sale.empNo,
        p_auth_user_id: authorization.actor.authUserId,
        p_actor_name: actorName,
      },
    );

    if (error) {
      console.error("Sale creation failed.", { code: error.code });
      if (error.code === "22023") {
        return errorResponse("Invalid sale fields or transaction reservation.", 400);
      }
      if (error.code === "23503") {
        return errorResponse("Choose an active customer and employee.", 409);
      }
      if (error.code === "23505") {
        return errorResponse("That transaction number is already in use.", 409);
      }
      return errorResponse("Could not add sale. Please try again.", 502);
    }
    if (data !== true) {
      console.error("Sale creation RPC returned an invalid result.");
      return errorResponse("Could not add sale. Please try again.", 502);
    }

    return Response.json(
      { success: true, transNo: sale.transNo },
      { status: 201, headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Sale creation service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not add sale. Please try again.", 503);
  }
}
