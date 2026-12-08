import { authorizeJobHistoryMutation } from "@/lib/human-resources/job-history-mutation-authorization";
import {
  hasOnlyFields,
  isRecord,
  isValidEffectiveDate,
  parseEmployeeNumber,
  parseJobCode,
  parseJobHistoryInput,
  type JobHistoryInput,
} from "@/lib/human-resources/job-history-validation";
import {
  isSameOriginRequest,
  readJsonRequestBody,
} from "@/lib/user-management/request";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "no-store" };

type RouteParams = {
  empno: string;
  jobcode: string;
  effdate: string;
};

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: NO_STORE });
}

function mutationError(
  error: { code?: string } | null,
  action: "edit" | "delete",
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

function validateSourceKeys(params: RouteParams): {
  empno: string;
  jobcode: string;
  effdate: string;
} | null {
  const empno = parseEmployeeNumber(params.empno);
  const jobcode = parseJobCode(params.jobcode);
  if (!empno || !jobcode || !isValidEffectiveDate(params.effdate)) return null;
  return { empno, jobcode, effdate: params.effdate };
}

async function mutate(
  action: "edit" | "delete",
  keys: { empno: string; jobcode: string; effdate: string },
  actorName: string,
  input: JobHistoryInput | null,
): Promise<Response> {
  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_jobhistory_with_actor",
      {
        p_action: action,
        p_empno: keys.empno,
        p_source_jobcode: keys.jobcode,
        p_source_effdate: keys.effdate,
        p_jobcode: input?.jobcode ?? null,
        p_effdate: input?.effdate ?? null,
        p_salary: input?.salary ?? null,
        p_deptcode: input?.deptcode ?? null,
        p_actor_name: actorName,
      },
    );
    if (error) return mutationError(error, action);
    if (data === false) {
      return errorResponse("Active Job History record not found.", 404);
    }
    if (data !== true) {
      console.error(`Job History ${action} RPC returned an invalid result.`);
      return errorResponse(`Could not ${action} Job History. Please try again.`, 502);
    }
    return Response.json({ success: true }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      `Job History ${action} service is unavailable.`,
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse(`Could not ${action} Job History. Please try again.`, 503);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<RouteParams> },
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Job History update request origin is not allowed.", 403);
  }

  const authorization = await authorizeJobHistoryMutation("hr.job_history_edit");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const keys = validateSourceKeys(await context.params);
  if (!keys) return errorResponse("Enter valid Job History record keys.", 400);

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

  return mutate("edit", keys, authorization.name, input);
}

export async function DELETE(
  request: Request,
  context: { params: Promise<RouteParams> },
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Job History deletion request origin is not allowed.", 403);
  }

  const authorization = await authorizeJobHistoryMutation("hr.job_history_delete");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const keys = validateSourceKeys(await context.params);
  if (!keys) return errorResponse("Enter valid Job History record keys.", 400);

  return mutate("delete", keys, authorization.name, null);
}
