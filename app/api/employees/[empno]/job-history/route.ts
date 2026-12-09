import { authorizeRight } from "@/lib/auth/rights-authorization";
import { authorizeJobHistoryMutation } from "@/lib/human-resources/job-history-mutation-authorization";
import {
  hasOnlyFields,
  isRecord,
  parseEmployeeNumber,
  parseJobHistoryInput,
} from "@/lib/human-resources/job-history-validation";
import {
  isSameOriginRequest,
  readJsonRequestBody,
} from "@/lib/user-management/request";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "no-store" };

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: NO_STORE });
}

function mutationError(
  error: { code?: string } | null,
  action: "add" | "edit",
): Response {
  console.error(`Job History ${action} failed.`, { code: error?.code });
  if (error?.code === "23505") {
    return errorResponse(
      "An active Job History record already exists for this employee and effective date.",
      409,
    );
  }
  if (error?.code === "PGRST202" || error?.code === "42883") {
    return errorResponse(
      "Job History save service is not configured. Please contact an administrator.",
      503,
    );
  }
  if (
    error?.code === "22023" ||
    error?.code === "22008" ||
    error?.code === "23514" ||
    error?.code === "23503"
  ) {
    return errorResponse(
      "Employee, job, or department must exist and be active, and the Job History fields must be valid.",
      400,
    );
  }
  return errorResponse(`Could not ${action} Job History. Please try again.`, 502);
}

function validateHistoryRow(
  value: unknown,
  empno: string,
  includeAdminFields: boolean,
): value is Record<string, unknown> {
  if (
    !isRecord(value) ||
    value.empno !== empno ||
    typeof value.jobcode !== "string" ||
    typeof value.effdate !== "string" ||
    (value.salary !== null &&
      typeof value.salary !== "number" &&
      typeof value.salary !== "string") ||
    (value.deptcode !== null && typeof value.deptcode !== "string")
  ) {
    return false;
  }

  return !includeAdminFields ||
    (typeof value.is_deleted === "boolean" &&
      (value.stamp === null || typeof value.stamp === "string"));
}

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ empno: string }> },
): Promise<Response> {
  const authorization = await authorizeRight("hr.job_history_view");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const { empno: rawEmpno } = await context.params;
  const empno = parseEmployeeNumber(rawEmpno);
  if (!empno) return errorResponse("Enter a valid Employee No.", 400);

  try {
    const supabase = getSupabaseAdminClient();
    const { data: employee, error: employeeError } = await supabase
      .from("employee")
      .select("empno")
      .eq("empno", empno)
      .maybeSingle();

    if (employeeError) {
      console.error("Job History employee lookup failed.", { code: employeeError.code });
      return errorResponse("Could not load Job History. Please try again.", 502);
    }
    if (!isRecord(employee) || employee.empno !== empno) {
      return errorResponse("Employee not found.", 404);
    }

    const isRegularUser = authorization.actor.role === "user";
    let query = supabase
      .from("jobhistory")
      .select(
        isRegularUser
          ? "empno,jobcode,effdate,salary,deptcode"
          : "empno,jobcode,effdate,salary,deptcode,is_deleted,stamp",
      )
      .eq("empno", empno);
    if (isRegularUser) query = query.eq("is_deleted", false);

    const { data, error } = await query
      .order("effdate", { ascending: false })
      .order("jobcode", { ascending: true });

    if (error || !Array.isArray(data)) {
      console.error("Job History query failed.", {
        code: error?.code,
        validData: Array.isArray(data),
      });
      return errorResponse("Could not load Job History. Please try again.", 502);
    }

    if (!data.every((row) => validateHistoryRow(row, empno, !isRegularUser))) {
      console.error("Job History query returned invalid rows.");
      return errorResponse("Could not load Job History. Please try again.", 502);
    }

    const jobHistory = isRegularUser
      ? data
      : data.map((row) => ({
        empno: row.empno,
        jobcode: row.jobcode,
        effdate: row.effdate,
        salary: row.salary,
        deptcode: row.deptcode,
        status: row.is_deleted ? "Inactive" : "Active",
        stamp: row.stamp,
      }));

    return Response.json({ jobHistory }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      "Job History service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Job History is temporarily unavailable.", 503);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ empno: string }> },
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Job History creation request origin is not allowed.", 403);
  }

  const authorization = await authorizeJobHistoryMutation("hr.job_history_add");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const { empno: rawEmpno } = await context.params;
  const empno = parseEmployeeNumber(rawEmpno);
  if (!empno) return errorResponse("Enter a valid Employee No.", 400);

  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    !hasOnlyFields(
      body,
      ["jobcode", "deptcode", "effdate", "salary"],
      ["jobcode", "deptcode", "effdate", "salary"],
    )
  ) {
    return errorResponse("Invalid Job History fields.", 400);
  }
  const input = parseJobHistoryInput(body);
  if (!input) {
    return errorResponse(
      "Enter a valid Job Code, Department Code, Effective Date, and nonnegative Salary with at most two decimal places.",
      400,
    );
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_jobhistory_with_actor",
      {
        p_action: "add",
        p_empno: empno,
        p_source_jobcode: null,
        p_source_effdate: null,
        p_jobcode: input.jobcode,
        p_effdate: input.effdate,
        p_salary: input.salary,
        p_deptcode: input.deptcode,
        p_actor_name: authorization.name,
      },
    );
    if (error) return mutationError(error, "add");
    if (data !== true) {
      console.error("Job History add RPC returned an invalid result.");
      return errorResponse("Could not add Job History. Please try again.", 502);
    }
    return Response.json({ success: true }, { status: 201, headers: NO_STORE });
  } catch (error) {
    console.error(
      "Job History add service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not add Job History. Please try again.", 503);
  }
}
