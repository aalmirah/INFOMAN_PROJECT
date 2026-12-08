import { authorizeEmployeeMutation } from "@/lib/human-resources/employee-mutation-authorization";
import {
  parseEmployeeFields,
  validateEmployeeSeparationDateFormat,
  validateEmployeeForm,
  type EmployeeFormValues,
} from "@/lib/human-resources/employee-validation";
import { isSameOriginRequest, readJsonRequestBody } from "@/lib/user-management/request";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "no-store" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: NO_STORE });
}

type EmployeeAction = "edit" | "delete" | "restore" | "sepdate";

function employeeUpdateError(
  error: { code?: string } | null,
  action: EmployeeAction,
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
    return errorResponse(
      action === "sepdate"
        ? "Separation Date cannot be earlier than Hire Date."
        : "Enter valid employee details and dates.",
      400,
    );
  }
  return errorResponse(
    action === "delete"
      ? "Could not delete employee. Please try again."
      : action === "restore"
        ? "Could not restore employee. Please try again."
        : "Could not update employee. Please try again.",
    502,
  );
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ empno: string }> },
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Employee update request origin is not allowed.", 403);
  }

  const { empno } = await context.params;
  const employeeNo = empno.trim();
  if (!employeeNo || Array.from(employeeNo).length > 5 || employeeNo.includes("\0")) {
    return errorResponse("Enter a valid Employee No.", 400);
  }

  const body = await readJsonRequestBody(request);
  if (!isRecord(body)) return errorResponse("Invalid employee action.", 400);
  const action: EmployeeAction = body.action === "delete" ||
      body.action === "restore" ||
      body.action === "sepdate"
    ? body.action
    : "edit";
  if (body.action !== undefined && body.action !== action) {
    return errorResponse("Unsupported employee action.", 400);
  }

  const actor = await authorizeEmployeeMutation(
    action === "delete" || action === "restore"
      ? "hr.employee_delete"
      : "hr.employee_edit",
  );
  if (!actor.allowed) return errorResponse(actor.error, actor.status);

  let employee: EmployeeFormValues | null = null;
  let separationDate: string | null = null;
  if (action === "delete" || action === "restore") {
    if (!hasOnlyFields(body, ["action"], ["action"])) {
      return errorResponse("Invalid employee action fields.", 400);
    }
  } else if (action === "sepdate") {
    if (!hasOnlyFields(body, ["action", "sepdate"], ["action", "sepdate"])) {
      return errorResponse("Invalid separation date fields.", 400);
    }
    if (body.sepdate !== null && typeof body.sepdate !== "string") {
      return errorResponse("Enter a valid Separation Date.", 400);
    }
    const rawSeparationDate = body.sepdate;
    const validationError = validateEmployeeSeparationDateFormat(rawSeparationDate);
    if (validationError) return errorResponse(validationError, 400);
    separationDate = rawSeparationDate;
  } else {
    if (
      !hasOnlyFields(
        body,
        ["lastname", "firstname", "gender", "birthdate", "hiredate", "sepdate"],
        ["lastname", "firstname", "gender", "birthdate", "hiredate"],
      )
    ) {
      return errorResponse("Invalid employee fields.", 400);
    }
    employee = parseEmployeeFields(body, employeeNo);
    if (!employee) {
      return errorResponse("Enter valid employee fields.", 400);
    }
    const validationError = validateEmployeeForm(employee);
    if (validationError) return errorResponse(validationError, 400);
  }

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_employee_with_actor",
      {
        p_action: action,
        p_empno: employee?.empno ?? employeeNo,
        p_lastname: employee?.lastname ?? null,
        p_firstname: employee?.firstname ?? null,
        p_gender: employee?.gender ?? null,
        p_birthdate: employee?.birthdate ?? null,
        p_hiredate: employee?.hiredate ?? null,
        p_sepdate: employee?.sepdate || separationDate,
        p_actor_name: actor.name,
      },
    );
    if (error) return employeeUpdateError(error, action);
    if (data === false) {
      return errorResponse(
        action === "delete"
          ? "Employee not found or already inactive."
          : action === "restore"
            ? "Employee not found or not inactive."
            : action === "edit"
              ? "Employee not found or no longer active."
              : "Employee not found.",
        404,
      );
    }
    if (data !== true) {
      console.error(`Employee ${action} RPC returned an invalid result.`);
      return employeeUpdateError(null, action);
    }
    return Response.json({ success: true }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      `Employee ${action} service is unavailable.`,
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse(
      action === "delete"
        ? "Could not delete employee. Please try again."
        : action === "restore"
          ? "Could not restore employee. Please try again."
          : "Could not update employee. Please try again.",
      503,
    );
  }
}
