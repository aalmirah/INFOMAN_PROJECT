import "server-only";

import { authorizeRight } from "@/lib/auth/rights-authorization";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export type JobHistoryMutationRight =
  | "hr.job_history_add"
  | "hr.job_history_edit"
  | "hr.job_history_delete";

export type JobHistoryMutationActor =
  | { allowed: true; name: string }
  | { allowed: false; error: string; status: number };

type MutationAuthorizationOptions = {
  adminsOnly?: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function authorizeJobHistoryMutation(
  right: JobHistoryMutationRight,
  options: MutationAuthorizationOptions = {},
): Promise<JobHistoryMutationActor> {
  const authorization = await authorizeRight(right);
  if (!authorization.allowed) {
    return {
      allowed: false,
      error: authorization.error,
      status: authorization.status,
    };
  }
  if (
    options.adminsOnly &&
    authorization.actor.role !== "admin" &&
    authorization.actor.role !== "superadmin"
  ) {
    return {
      allowed: false,
      error: "Only Admins and Superadmins can restore Job History.",
      status: 403,
    };
  }

  try {
    const { data, error } = await getSupabaseAdminClient()
      .from("profiles")
      .select("first_name, last_name")
      .eq("id", authorization.actor.authUserId)
      .maybeSingle();

    if (error) {
      console.error("Job History actor profile lookup failed.", { code: error.code });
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
        error: "The authenticated user's full name cannot fit the Job History audit stamp.",
        status: 503,
      };
    }
    return { allowed: true, name };
  } catch (error) {
    console.error(
      "Job History actor profile service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return {
      allowed: false,
      error: "Could not verify the authenticated user's full name.",
      status: 503,
    };
  }
}
