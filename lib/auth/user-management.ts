import "server-only";

import { authorizeActor } from "@/lib/auth/rights-authorization";
import type { UserManagementActor } from "@/lib/user-management/permissions";

export type { UserManagementActor } from "@/lib/user-management/permissions";
export { canManageProfile } from "@/lib/user-management/permissions";

type ActorResult =
  | { actor: UserManagementActor; error?: never; status?: never }
  | { actor: null; error: string; status: 401 | 403 | 503 };

export async function getUserManagementActor(): Promise<ActorResult> {
  const result = await authorizeActor();
  if (!result.allowed) {
    return { actor: null, error: result.error, status: result.status };
  }
  if (result.actor.role !== "admin" && result.actor.role !== "superadmin") {
    return {
      actor: null,
      error: "Administrator access is required.",
      status: 403,
    };
  }

  return {
    actor: {
      id: result.actor.authUserId,
      role: result.actor.role,
    },
  };
}
