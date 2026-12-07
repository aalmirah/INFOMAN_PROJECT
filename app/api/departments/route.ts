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
const DEPARTMENT_STATUSES = ["all", "active", "inactive"] as const;
const DEPARTMENT_ACTIONS = ["edit", "delete", "restore"] as const;

type DepartmentStatus = (typeof DEPARTMENT_STATUSES)[number];
type DepartmentAction = (typeof DEPARTMENT_ACTIONS)[number];
type DepartmentMutation = "add" | DepartmentAction;
type DepartmentInput = { deptcode: string; deptname: string };
type DepartmentStatusCounts = { all: number; active: number; inactive: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDepartmentStatus(value: string): value is DepartmentStatus {
  return DEPARTMENT_STATUSES.some((status) => status === value);
}

function isDepartmentAction(value: string): value is DepartmentAction {
  return DEPARTMENT_ACTIONS.some((action) => action === value);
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

function parseDepartmentInput(
  value: Record<string, unknown>,
): DepartmentInput | null {
  if (
    typeof value.deptcode !== "string" ||
    typeof value.deptname !== "string"
  ) {
    return null;
  }

  const deptcode = value.deptcode.trim();
  const deptname = value.deptname.trim();
  if (
    !deptcode ||
    Array.from(deptcode).length > 3 ||
    !deptname ||
    Array.from(deptname).length > 20 ||
    deptcode.includes("\0") ||
    deptname.includes("\0")
  ) {
    return null;
  }

  return { deptcode, deptname };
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

async function getDepartmentActorName(authUserId: string): Promise<string | null> {
  try {
    const { data, error } = await getSupabaseAdminClient()
      .from("profiles")
      .select("first_name, last_name")
      .eq("id", authUserId)
      .maybeSingle();

    if (error) {
      console.error("Department actor profile lookup failed.", { code: error.code });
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
      "Department actor profile service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return null;
  }
}

function departmentMutationError(
  error: { code?: string } | null,
  action: DepartmentMutation,
): Response {
  console.error(`Department ${action} failed.`, { code: error?.code });
  if (error?.code === "23505") {
    return errorResponse("A department with that code already exists.", 409);
  }
  if (action === "delete" && error?.code === "P0001") {
    return errorResponse(
      "This department cannot be deactivated while active Job History records exist.",
      409,
    );
  }
  if (error?.code === "22023") {
    return errorResponse(
      "Enter a department code up to 3 characters and a department name up to 20 characters.",
      400,
    );
  }
  const label = action === "add" ? "add" : action;
  return errorResponse(`Could not ${label} department. Please try again.`, 502);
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

  if (!isDepartmentStatus(requestedStatus)) {
    return errorResponse("Invalid department list filters.", 400);
  }

  try {
    const supabase = getSupabaseAdminClient();
    let query = supabase
      .from("department")
      .select(
        authorization.actor.role === "user"
          ? "deptcode, deptname, is_deleted"
          : "deptcode, deptname, is_deleted, stamp",
      );

    if (requestedStatus === "active") query = query.eq("is_deleted", false);
    if (requestedStatus === "inactive") query = query.eq("is_deleted", true);
    if (search) {
      query = query.or(
        `deptcode.ilike.*${search}*,deptname.ilike.*${search}*`,
      );
    }

    const { data, error } = await query.order("deptcode", { ascending: true });
    if (error || !Array.isArray(data)) {
      console.error("Department list query failed.", {
        code: error?.code,
        validData: Array.isArray(data),
      });
      return errorResponse("Could not load departments. Please try again.", 502);
    }

    const rows: Record<string, unknown>[] = [];
    for (const row of data) {
      if (
        !isRecord(row) ||
        typeof row.deptcode !== "string" ||
        (row.deptname !== null && typeof row.deptname !== "string") ||
        typeof row.is_deleted !== "boolean" ||
        (authorization.actor.role !== "user" &&
          row.stamp !== null &&
          typeof row.stamp !== "string")
      ) {
        console.error("Department list query returned invalid rows.");
        return errorResponse("Could not load departments. Please try again.", 502);
      }
      rows.push(row);
    }

    const countQuery = () => supabase
      .from("department")
      .select("deptcode", { count: "exact", head: true });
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
      console.error("Department status counts query failed.", {
        all: allCount.error?.code,
        active: activeCount.error?.code,
        inactive: inactiveCount.error?.code,
      });
      return errorResponse("Could not load department status counts.", 502);
    }

    const canAdd = hasGrantedRight(authorization.rights, "hr.department_add");
    const canEdit = hasGrantedRight(authorization.rights, "hr.department_edit");
    const canDelete = hasGrantedRight(authorization.rights, "hr.department_delete");
    const departments = rows.map((row) => {
      const active = row.is_deleted === false;
      const actions: DepartmentAction[] = active
        ? [
          ...(canEdit ? ["edit" as const] : []),
          ...(canDelete ? ["delete" as const] : []),
        ]
        : canDelete
          ? ["restore"]
          : [];
      return authorization.actor.role === "user"
        ? { deptcode: row.deptcode, deptname: row.deptname, actions }
        : {
          deptcode: row.deptcode,
          deptname: row.deptname,
          is_deleted: row.is_deleted,
          stamp: row.stamp,
          actions,
        };
    });

    return Response.json(
      {
        departments,
        status: requestedStatus,
        statusCounts: {
          all: allCount.count,
          active: activeCount.count,
          inactive: inactiveCount.count,
        } satisfies DepartmentStatusCounts,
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
      "Department list service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Department list is temporarily unavailable.", 503);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Department creation request origin is not allowed.", 403);
  }

  const authorization = await authorizeRight("hr.department_add");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const actorName = await getDepartmentActorName(authorization.actor.authUserId);
  if (!actorName) {
    return errorResponse("Could not verify the authenticated user's full name.", 503);
  }
  if (Array.from(actorName).length > 32) {
    return errorResponse(
      "The authenticated user's full name cannot fit the department audit stamp.",
      503,
    );
  }

  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    !hasOnlyFields(body, ["deptcode", "deptname"], ["deptcode", "deptname"])
  ) {
    return errorResponse("Invalid department fields.", 400);
  }
  const department = parseDepartmentInput(body);
  if (!department) {
    return errorResponse(
      "Enter a department code up to 3 characters and a non-empty department name up to 20 characters.",
      400,
    );
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_department_with_actor",
      {
        p_action: "add",
        p_deptcode: department.deptcode,
        p_deptname: department.deptname,
        p_actor_name: actorName,
      },
    );
    if (error) return departmentMutationError(error, "add");
    if (data !== true) {
      console.error("Department creation RPC returned an invalid result.");
      return errorResponse("Could not add department. Please try again.", 502);
    }

    return Response.json({ success: true }, { status: 201, headers: NO_STORE });
  } catch (error) {
    console.error(
      "Department creation service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not add department. Please try again.", 503);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Department update request origin is not allowed.", 403);
  }

  const body = await readJsonRequestBody(request);
  if (!isRecord(body) || typeof body.action !== "string") {
    return errorResponse("Invalid department action.", 400);
  }
  const action = body.action;
  if (!isDepartmentAction(action)) {
    return errorResponse("Unsupported department action.", 400);
  }

  const rightCode = action === "edit"
    ? "hr.department_edit"
    : "hr.department_delete";
  const authorization = await authorizeRight(rightCode);
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const actorName = await getDepartmentActorName(authorization.actor.authUserId);
  if (!actorName) {
    return errorResponse("Could not verify the authenticated user's full name.", 503);
  }
  if (Array.from(actorName).length > 32) {
    return errorResponse(
      "The authenticated user's full name cannot fit the department audit stamp.",
      503,
    );
  }

  if (
    typeof body.deptcode !== "string" ||
    !body.deptcode.trim() ||
    Array.from(body.deptcode.trim()).length > 3 ||
    body.deptcode.includes("\0")
  ) {
    return errorResponse("Enter a valid department code up to 3 characters.", 400);
  }
  const deptcode = body.deptcode.trim();

  let deptname: string | null = null;
  if (action === "edit") {
    if (
      !hasOnlyFields(
        body,
        ["action", "deptcode", "deptname"],
        ["action", "deptcode", "deptname"],
      )
    ) {
      return errorResponse("Invalid department fields.", 400);
    }
    if (
      typeof body.deptname !== "string" ||
      !body.deptname.trim() ||
      Array.from(body.deptname.trim()).length > 20 ||
      body.deptname.includes("\0")
    ) {
      return errorResponse(
        "Department Name is required and must be at most 20 characters.",
        400,
      );
    }
    deptname = body.deptname.trim();
  } else if (
    !hasOnlyFields(body, ["action", "deptcode"], ["action", "deptcode"])
  ) {
    return errorResponse("Invalid department action fields.", 400);
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_department_with_actor",
      {
        p_action: action,
        p_deptcode: deptcode,
        p_deptname: deptname,
        p_actor_name: actorName,
      },
    );
    if (error) return departmentMutationError(error, action);
    if (data === false) {
      return errorResponse("Department not found or no longer in that state.", 404);
    }
    if (data !== true) {
      console.error(`Department ${action} RPC returned an invalid result.`);
      return errorResponse(`Could not ${action} department. Please try again.`, 502);
    }

    return Response.json({ success: true }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      `Department ${action} service is unavailable.`,
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse(`Could not ${action} department. Please try again.`, 503);
  }
}
