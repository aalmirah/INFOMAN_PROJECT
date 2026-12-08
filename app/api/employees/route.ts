import {
  authorizeModule,
  hasGrantedRight,
} from "@/lib/auth/rights-authorization";
import {
  isSameOriginRequest,
  readJsonRequestBody,
} from "@/lib/user-management/request";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  parseEmployeeFields,
  validateEmployeeForm,
  type EmployeeFormValues,
} from "@/lib/human-resources/employee-validation";
import { authorizeEmployeeMutation } from "@/lib/human-resources/employee-mutation-authorization";

const NO_STORE = { "Cache-Control": "no-store" };
const EMPLOYEE_STATUSES = ["all", "active", "inactive"] as const;

type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEmployeeStatus(value: string): value is EmployeeStatus {
  return EMPLOYEE_STATUSES.some((status) => status === value);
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

function hasOnlyFields(
  value: Record<string, unknown>,
  allowed: string[],
  required: string[],
): boolean {
  const keys = Object.keys(value);
  return keys.every((key) => allowed.includes(key)) &&
    required.every((key) => Object.hasOwn(value, key));
}

function employeeMutationError(
  error: { code?: string } | null,
  action: "add" | "edit",
): Response {
  console.error(`Employee ${action} failed.`, { code: error?.code });
  if (error?.code === "23505") {
    return errorResponse("An employee with that number already exists.", 409);
  }
  if (error?.code === "PGRST202" || error?.code === "42883") {
    return errorResponse(
      "Employee save service is not configured. Please contact an administrator.",
      503,
    );
  }
  if (error?.code === "22023" || error?.code === "22008" || error?.code === "23514") {
    return errorResponse("Enter valid employee details and dates.", 400);
  }
  return errorResponse(
    action === "add"
      ? "Could not add employee. Please try again."
      : "Could not update employee. Please try again.",
    502,
  );
}

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const authorization = await authorizeModule("HR");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const url = new URL(request.url);
  const search = sanitizeSearch(url.searchParams.get("search") ?? "");
  const requestedStatus = url.searchParams.get("status") ??
    (authorization.actor.role === "user" ? "active" : "all");

  if (!isEmployeeStatus(requestedStatus)) {
    return errorResponse("Invalid employee list filters.", 400);
  }
  const status: EmployeeStatus = authorization.actor.role === "user"
    ? "active"
    : requestedStatus;

  try {
    const supabase = getSupabaseAdminClient();
    let query = supabase
      .from("employee")
      .select(
        authorization.actor.role === "user"
          ? "empno,lastname,firstname,gender,birthdate,hiredate,sepdate"
          : "empno,lastname,firstname,gender,birthdate,hiredate,sepdate,is_deleted,stamp",
      );

    if (status === "active") query = query.eq("is_deleted", false);
    if (status === "inactive") query = query.eq("is_deleted", true);
    if (search) {
      query = query.or(
        `empno.ilike.*${search}*,lastname.ilike.*${search}*,firstname.ilike.*${search}*`,
      );
    }

    const { data, error } = await query.order("empno", { ascending: true });
    if (error || !Array.isArray(data)) {
  console.error("Employee list query failed.", {
    code: error?.code,
    message: error?.message,
    details: error?.details,
    hint: error?.hint,
    validData: Array.isArray(data),
  });
      return errorResponse("Could not load employees. Please try again.", 502);
    }

    const rows: Record<string, unknown>[] = [];
    for (const row of data) {
      if (
        !isRecord(row) ||
        typeof row.empno !== "string" ||
        (row.lastname !== null && typeof row.lastname !== "string") ||
        (row.firstname !== null && typeof row.firstname !== "string") ||
        (row.gender !== null && typeof row.gender !== "string") ||
        (row.birthdate !== null && typeof row.birthdate !== "string") ||
        (row.hiredate !== null && typeof row.hiredate !== "string") ||
        (row.sepdate !== null && typeof row.sepdate !== "string") ||
        (authorization.actor.role !== "user" &&
          typeof row.is_deleted !== "boolean") ||
        (authorization.actor.role !== "user" &&
          row.stamp !== null &&
          typeof row.stamp !== "string")
      ) {
        console.error("Employee list query returned invalid rows.");
        return errorResponse("Could not load employees. Please try again.", 502);
      }
      rows.push(
        authorization.actor.role === "user"
          ? row
          : {
            empno: row.empno,
            lastname: row.lastname,
            firstname: row.firstname,
            gender: row.gender,
            birthdate: row.birthdate,
            hiredate: row.hiredate,
            sepdate: row.sepdate,
            status: row.is_deleted ? "Inactive" : "Active",
            stamp: row.stamp,
          },
      );
    }

    let statusCounts: { all: number; active: number; inactive: number } | null = null;
    if (authorization.actor.role !== "user") {
      const countQuery = () => supabase
        .from("employee")
        .select("empno", { count: "exact", head: true });
      const [allCount, activeCount, inactiveCount] = await Promise.all([
        countQuery(),
        countQuery().eq("is_deleted", false),
        countQuery().eq("is_deleted", true),
      ]);
      if (
        allCount.error ||
        activeCount.error ||
        inactiveCount.error ||
        !isSafeCount(allCount.count) ||
        !isSafeCount(activeCount.count) ||
        !isSafeCount(inactiveCount.count)
      ) {
        console.error("Employee status counts query failed.", {
          all: allCount.error?.code,
          active: activeCount.error?.code,
          inactive: inactiveCount.error?.code,
        });
        return errorResponse("Could not load employee status counts.", 502);
      }
      statusCounts = {
        all: allCount.count,
        active: activeCount.count,
        inactive: inactiveCount.count,
      };
    }

    return Response.json(
      {
        employees: rows,
        status,
        statusCounts,
        permissions: {
          showAdminColumns: authorization.actor.role !== "user",
          canAdd: hasGrantedRight(authorization.rights, "hr.employee_add"),
          canEdit: hasGrantedRight(authorization.rights, "hr.employee_edit"),
          canDelete: hasGrantedRight(authorization.rights, "hr.employee_delete"),
        },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Employee list service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Employee list is temporarily unavailable.", 503);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Employee creation request origin is not allowed.", 403);
  }

  const actor = await authorizeEmployeeMutation("hr.employee_add");
  if (!actor.allowed) return errorResponse(actor.error, actor.status);

  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    !hasOnlyFields(
      body,
      ["empno", "lastname", "firstname", "gender", "birthdate", "hiredate", "sepdate"],
      ["empno", "lastname", "firstname", "gender", "birthdate", "hiredate"],
    )
  ) {
    return errorResponse("Invalid employee fields.", 400);
  }

  const employee: EmployeeFormValues | null = parseEmployeeFields(body, body.empno);
  if (!employee) {
    return errorResponse("Enter valid employee fields.", 400);
  }
  const validationError = validateEmployeeForm(employee);
  if (validationError) return errorResponse(validationError, 400);

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_employee_with_actor",
      {
        p_action: "add",
        p_empno: employee.empno,
        p_lastname: employee.lastname,
        p_firstname: employee.firstname,
        p_gender: employee.gender,
        p_birthdate: employee.birthdate,
        p_hiredate: employee.hiredate,
        p_sepdate: employee.sepdate || null,
        p_actor_name: actor.name,
      },
    );
    if (error) return employeeMutationError(error, "add");
    if (data !== true) {
      console.error("Employee creation RPC returned an invalid result.");
      return errorResponse("Could not add employee. Please try again.", 502);
    }
    return Response.json({ success: true }, { status: 201, headers: NO_STORE });
  } catch (error) {
    console.error(
      "Employee creation service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not add employee. Please try again.", 503);
  }
}
