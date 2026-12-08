import { authorizeEmployeeMutation } from "@/lib/human-resources/employee-mutation-authorization";
import {
  parseEmployeeFields,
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

function employeeUpdateError(error: { code?: string } | null): Response {
  console.error("Employee edit failed.", { code: error?.code });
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
  return errorResponse("Could not update employee. Please try again.", 502);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ empno: string }> },
): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse("Employee update request origin is not allowed.", 403);
  }

  const { empno } = await context.params;
  const actor = await authorizeEmployeeMutation("hr.employee_edit");
  if (!actor.allowed) return errorResponse(actor.error, actor.status);

  const body = await readJsonRequestBody(request);
  if (
    !isRecord(body) ||
    !hasOnlyFields(
      body,
      ["lastname", "firstname", "gender", "birthdate", "hiredate", "sepdate"],
      ["lastname", "firstname", "gender", "birthdate", "hiredate"],
    )
  ) {
    return errorResponse("Invalid employee fields.", 400);
  }

  const employee: EmployeeFormValues | null = parseEmployeeFields(body, empno);
  if (!employee) {
    return errorResponse("Enter valid employee fields.", 400);
  }
  const validationError = validateEmployeeForm(employee);
  if (validationError) return errorResponse(validationError, 400);

  try {
    const { data, error } = await getSupabaseAdminClient().rpc(
      "mutate_employee_with_actor",
      {
        p_action: "edit",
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
    if (error) return employeeUpdateError(error);
    if (data === false) {
      return errorResponse("Employee not found or no longer active.", 404);
    }
    if (data !== true) {
      console.error("Employee edit RPC returned an invalid result.");
      return errorResponse("Could not update employee. Please try again.", 502);
    }
    return Response.json({ success: true }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      "Employee update service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Could not update employee. Please try again.", 503);
  }
}
