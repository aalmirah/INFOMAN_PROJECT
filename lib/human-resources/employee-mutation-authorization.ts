import "server-only";

import { authorizeRight } from "@/lib/auth/rights-authorization";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export type EmployeeMutationRight =
  | "hr.employee_add"
  | "hr.employee_edit"
  | "hr.employee_delete";

export type EmployeeMutationActor =
  | { allowed: true; name: string }
  | { allowed: false; error: string; status: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function authorizeEmployeeMutation(
  right: EmployeeMutationRight,
): Promise<EmployeeMutationActor> {
  const authorization = await authorizeRight(right);
  if (!authorization.allowed) {
    return {
      allowed: false,
      error: authorization.error,
      status: authorization.status,
    };
  }

  try {
    const { data, error } = await getSupabaseAdminClient()
      .from("profiles")
      .select("first_name, last_name")
      .eq("id", authorization.actor.authUserId)
      .maybeSingle();

    if (error) {
      console.error("Employee actor profile lookup failed.", { code: error.code });
      return {
        allowed: false,
        error: "Could not verify the authenticated user's full name.",
        status: 503,
      };
    }
    if (!isRecord(data)) {
      return {
        allowed: false,
        error: "Could not verify the authenticated user's full name.",
        status: 503,
      };
    }

    const firstName = typeof data.first_name === "string" ? data.first_name.trim() : "";
    const lastName = typeof data.last_name === "string" ? data.last_name.trim() : "";
    const name = [firstName, lastName].filter(Boolean).join(" ");
    if (!name || name.toLowerCase() === "authenticator") {
      return {
        allowed: false,
        error: "Could not verify the authenticated user's full name.",
        status: 503,
      };
    }
    if (Array.from(name).length > 32) {
      return {
        allowed: false,
        error: "The authenticated user's full name cannot fit the employee audit stamp.",
        status: 503,
      };
    }
    return { allowed: true, name };
  } catch (error) {
    console.error(
      "Employee actor profile service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return {
      allowed: false,
      error: "Could not verify the authenticated user's full name.",
      status: 503,
    };
  }
}
