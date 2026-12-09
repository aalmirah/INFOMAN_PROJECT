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
const JOB_STATUSES = ["all", "active", "inactive"] as const;
const JOB_ACTIONS = ["edit", "delete", "restore"] as const;

type JobStatus = (typeof JOB_STATUSES)[number];
type JobAction = (typeof JOB_ACTIONS)[number];
type JobMutation = "add" | JobAction;
type JobInput = { jobcode: string; jobdesc: string };
type JobStatusCounts = { all: number; active: number; inactive: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJobStatus(value: string): value is JobStatus {
  return JOB_STATUSES.some((status) => status === value);
}

function isJobAction(value: string): value is JobAction {
  return JOB_ACTIONS.some((action) => action === value);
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

function parseJobInput(value: Record<string, unknown>): JobInput | null {
  if (
    typeof value.jobcode !== "string" ||
    typeof value.jobdesc !== "string"
  ) {
    return null;
  }

  const jobcode = value.jobcode.trim();
  const jobdesc = value.jobdesc.trim();
  if (
    !jobcode ||
    Array.from(jobcode).length > 4 ||
    !jobdesc ||
    Array.from(jobdesc).length > 20 ||
    jobcode.includes("\0") ||
    jobdesc.includes("\0")
  ) {
    return null;
  }

  return { jobcode, jobdesc };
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

async function getJobActorName(authUserId: string): Promise<string | null> {
  try {
    const { data, error } = await getSupabaseAdminClient()
      .from("profiles")
      .select("first_name, last_name")
      .eq("id", authUserId)
      .maybeSingle();

    if (error) {
      console.error("Job actor profile lookup failed.", { code: error.code });
      return null;
    }
    if (!isRecord(data)) return null;

    const firstName = typeof data.first_name === "string" ? data.first_name.trim() : "";
    const lastName = typeof data.last_name === "string" ? data.last_name.trim() : "";
    const fullName = [firstName, lastName].filter(Boolean).join(" ");
    if (!fullName || fullName.toLowerCase() === "authenticator") return null;
    return fullName;
  } catch (error) {
    console.error(
      "Job actor profile service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return null;
  }
}

function jobMutationError(
  error: { code?: string } | null,
  action: JobMutation,
): Response {
  console.error(`Job ${action} failed.`, { code: error?.code });
  if (error?.code === "23505") {
    return errorResponse("A job with that code already exists.", 409);
  }
  if (action === "delete" && error?.code === "P0001") {
    return errorResponse(
      "This job cannot be deleted while active Job History records exist.",
      409,
    );
  }
  if (error?.code === "22023") {
    return errorResponse(
      "Enter a job code up to 4 characters and a non-empty job description up to 20 characters.",
      400,
    );
  }
  const label = action === "add" ? "add" : action;
  return errorResponse(`Could not ${label} job. Please try again.`, 502);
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

  if (!isJobStatus(requestedStatus)) {
    return errorResponse("Invalid job list filters.", 400);
  }

  const status: JobStatus = authorization.actor.role === "user"
    ? "active"
    : requestedStatus;

  try {
    const supabase = getSupabaseAdminClient();
    let query = supabase
      .from("job")
      .select(
        authorization.actor.role === "user"
          ? "jobcode, jobdesc, is_deleted"
          : "jobcode, jobdesc, is_deleted, stamp",
      );

    if (status === "active") query = query.eq("is_deleted", false);
    if (status === "inactive") query = query.eq("is_deleted", true);
    if (search) {
      query = query.or(
        `jobcode.ilike.*${search}*,jobdesc.ilike.*${search}*`,
      );
    }

    const { data, error } = await query.order("jobcode", { ascending: true });
    if (error || !Array.isArray(data)) {
      console.error("Job list query failed.", {
        code: error?.code,
        validData: Array.isArray(data),
      });
      return errorResponse("Could not load jobs. Please try again.", 502);
    }

    const rows: Record<string, unknown>[] = [];
    for (const row of data) {
      if (
        !isRecord(row) ||
        typeof row.jobcode !== "string" ||
        (row.jobdesc !== null && typeof row.jobdesc !== "string") ||
        typeof row.is_deleted !== "boolean" ||
        (authorization.actor.role !== "user" &&
          row.stamp !== null &&
          typeof row.stamp !== "string")
      ) {
        console.error("Job list query returned invalid rows.");
        return errorResponse("Could not load jobs. Please try again.", 502);
      }
      rows.push(row);
    }

    let statusCounts: JobStatusCounts | null = null;
    if (authorization.actor.role !== "user") {
      const countQuery = () => supabase
        .from("job")
        .select("jobcode", { count: "exact", head: true });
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
        console.error("Job status counts query failed.", {
          all: allCount.error?.code,
          active: activeCount.error?.code,
          inactive: inactiveCount.error?.code,
        });
        return errorResponse("Could not load job status counts.", 502);
      }
      statusCounts = {
        all: allCount.count,
        active: activeCount.count,
        inactive: inactiveCount.count,
      };
    }

    const canAdd = hasGrantedRight(authorization.rights, "hr.job_add");
    const canEdit = hasGrantedRight(authorization.rights, "hr.job_edit");
    const canDelete = hasGrantedRight(authorization.rights, "hr.job_delete");
    const jobs = rows.map((row) => {
      const active = row.is_deleted === false;
      const actions: JobAction[] = active
        ? [
          ...(canEdit ? ["edit" as const] : []),
          ...(canDelete ? ["delete" as const] : []),
        ]
        : canDelete
          ? ["restore"]
          : [];
      return authorization.actor.role === "user"
        ? { jobcode: row.jobcode, jobdesc: row.jobdesc, actions }
        : {
          jobcode: row.jobcode,
          jobdesc: row.jobdesc,
          is_deleted: row.is_deleted,
          stamp: row.stamp,
          actions,
        };
    });

    return Response.json(
      {
        jobs,
        status,
        statusCounts,
        permissions: {
          canAdd,
          canEdit,
          canDelete,
          showAdminColumns: authorization.actor.role !== "user",
        },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "Job list service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Job list is temporarily unavailable.", 503);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Job creation request origin is not allowed.", 403);
  }

  const authorization = await authorizeRight("hr.job_add");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const actorName = await getJobActorName(authorization.actor.authUserId);
  if (!actorName) {
    return errorResponse("Could not verify the authenticated user's full name.", 503);
  }
  if (Array.from(actorName).length > 32) {
    return errorResponse(
      "The authenticated user's full name cannot fit the job audit stamp.",
      503,
    );
  }

  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    !hasOnlyFields(body, ["jobcode", "jobdesc"], ["jobcode", "jobdesc"])
  ) {
    return errorResponse("Invalid job fields.", 400);
  }
  const job = parseJobInput(body);
  if (!job) {
    return errorResponse(
      "Enter a job code up to 4 characters and a non-empty job description up to 20 characters.",
      400,
    );
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_job_with_actor",
      {
        p_action: "add",
        p_jobcode: job.jobcode,
        p_jobdesc: job.jobdesc,
        p_actor_name: actorName,
      },
    );
    if (error) return jobMutationError(error, "add");
    if (data !== true) {
      console.error("Job creation RPC returned an invalid result.");
      return errorResponse("Could not add job. Please try again.", 502);
    }

    return Response.json({ success: true }, { status: 201, headers: NO_STORE });
  } catch (error) {
    console.error(
      "Job creation service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not add job. Please try again.", 503);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Job update request origin is not allowed.", 403);
  }

  const body = await readJsonRequestBody(request);
  if (!isRecord(body) || typeof body.action !== "string") {
    return errorResponse("Invalid job action.", 400);
  }
  const action = body.action;
  if (!isJobAction(action)) {
    return errorResponse("Unsupported job action.", 400);
  }

  const rightCode = action === "edit" ? "hr.job_edit" : "hr.job_delete";
  const authorization = await authorizeRight(rightCode);
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const actorName = await getJobActorName(authorization.actor.authUserId);
  if (!actorName) {
    return errorResponse("Could not verify the authenticated user's full name.", 503);
  }
  if (Array.from(actorName).length > 32) {
    return errorResponse(
      "The authenticated user's full name cannot fit the job audit stamp.",
      503,
    );
  }

  if (
    typeof body.jobcode !== "string" ||
    !body.jobcode.trim() ||
    Array.from(body.jobcode.trim()).length > 4 ||
    body.jobcode.includes("\0")
  ) {
    return errorResponse("Enter a valid job code up to 4 characters.", 400);
  }
  const jobcode = body.jobcode.trim();

  let jobdesc: string | null = null;
  if (action === "edit") {
    if (
      !hasOnlyFields(
        body,
        ["action", "jobcode", "jobdesc"],
        ["action", "jobcode", "jobdesc"],
      )
    ) {
      return errorResponse("Invalid job fields.", 400);
    }
    if (
      typeof body.jobdesc !== "string" ||
      !body.jobdesc.trim() ||
      Array.from(body.jobdesc.trim()).length > 20 ||
      body.jobdesc.includes("\0")
    ) {
      return errorResponse(
        "Job Description is required and must be at most 20 characters.",
        400,
      );
    }
    jobdesc = body.jobdesc.trim();
  } else if (
    !hasOnlyFields(body, ["action", "jobcode"], ["action", "jobcode"])
  ) {
    return errorResponse("Invalid job action fields.", 400);
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_job_with_actor",
      {
        p_action: action,
        p_jobcode: jobcode,
        p_jobdesc: jobdesc,
        p_actor_name: actorName,
      },
    );
    if (error) return jobMutationError(error, action);
    if (data === false) {
      return errorResponse("Job not found or no longer in that state.", 404);
    }
    if (data !== true) {
      console.error(`Job ${action} RPC returned an invalid result.`);
      return errorResponse(`Could not ${action} job. Please try again.`, 502);
    }

    return Response.json({ success: true }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      `Job ${action} service is unavailable.`,
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse(`Could not ${action} job. Please try again.`, 503);
  }
}
