import {
  authorizeModule,
  authorizeRight,
  hasGrantedRight,
} from "@/lib/auth/rights-authorization";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  isSameOriginRequest,
  readJsonRequestBody,
} from "@/lib/user-management/request";

const NO_STORE = { "Cache-Control": "no-store" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: NO_STORE });
}

export async function GET(): Promise<Response> {
  const authorization = await authorizeModule("SALES");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }
  if (
    !hasGrantedRight(authorization.rights, "sales.sale_add") &&
    !hasGrantedRight(authorization.rights, "sales.sale_edit")
  ) {
    return errorResponse("You do not have permission to edit Sales Headers.", 403);
  }

  try {
    const supabase = getSupabaseAdminClient();
    const [customersResult, employeesResult] = await Promise.all([
      supabase
        .from("customer")
        .select("custno,custname")
        .eq("is_deleted", false)
        .order("custno", { ascending: true }),
      supabase
        .from("employee")
        .select("empno,firstname,lastname")
        .eq("is_deleted", false)
        .order("lastname", { ascending: true })
        .order("firstname", { ascending: true }),
    ]);

    if (
      customersResult.error ||
      employeesResult.error ||
      !Array.isArray(customersResult.data) ||
      !Array.isArray(employeesResult.data)
    ) {
      console.error("Sales form options query failed.", {
        customers: customersResult.error?.code,
        employees: employeesResult.error?.code,
      });
      return errorResponse("Could not load active customers and employees.", 502);
    }

    const customers = customersResult.data.map((row) => {
      if (
        typeof row.custno !== "string" ||
        (typeof row.custname !== "string" && row.custname !== null)
      ) {
        return null;
      }
      return {
        custNo: row.custno,
        customerName: row.custname ?? "Not provided",
      };
    });
    const employees = employeesResult.data.map((row) => {
      if (
        typeof row.empno !== "string" ||
        (typeof row.firstname !== "string" && row.firstname !== null) ||
        (typeof row.lastname !== "string" && row.lastname !== null)
      ) {
        return null;
      }
      const employeeName = [row.firstname, row.lastname]
        .filter((name): name is string => typeof name === "string" && name.trim().length > 0)
        .join(" ");
      return { empNo: row.empno, employeeName };
    });

    if (customers.some((customer) => customer === null) ||
      employees.some((employee) => employee === null)) {
      console.error("Sales form options query returned invalid rows.");
      return errorResponse("Could not load active customers and employees.", 502);
    }

    return Response.json(
      { customers, employees },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Sales form options service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Sales form options are temporarily unavailable.", 503);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Sale reservation request origin is not allowed.", 403);
  }

  const authorization = await authorizeRight("sales.sale_add");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  try {
    const { data: transNo, error } = await getSupabaseAdminClient().rpc(
      "reserve_sale_transno",
      { p_auth_user_id: authorization.actor.authUserId },
    );
    if (error || typeof transNo !== "string" || !/^TR\d{6}$/.test(transNo)) {
      console.error("Sale transaction number reservation failed.", {
        code: error?.code,
      });
      return errorResponse("Could not prepare a transaction number. Please try again.", 502);
    }

    return Response.json({ transNo }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      "Sale transaction number reservation service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not prepare a transaction number. Please try again.", 503);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Sale reservation request origin is not allowed.", 403);
  }

  const authorization = await authorizeRight("sales.sale_add");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    Object.keys(body).length !== 1 ||
    typeof body.transNo !== "string" ||
    !/^TR\d{6}$/.test(body.transNo)
  ) {
    return errorResponse("Invalid transaction number reservation.", 400);
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "release_sale_transno",
      {
        p_transno: body.transNo,
        p_auth_user_id: authorization.actor.authUserId,
      },
    );
    if (error || typeof data !== "boolean") {
      console.error("Sale transaction number release failed.", {
        code: error?.code,
      });
      return errorResponse("Could not release the transaction number.", 502);
    }

    return Response.json(
      { success: true, released: data },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Sale transaction number release service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not release the transaction number.", 503);
  }
}
