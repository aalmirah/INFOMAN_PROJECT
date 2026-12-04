import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  canManageProfile,
  getUserManagementActor,
} from "@/lib/auth/user-management";
import {
  isLastActiveSuperadmin,
  LAST_SUPERADMIN_MESSAGE,
} from "@/lib/auth/superadmin";
import {
  ensureErpAccount,
  type ErpAccountStatus,
  type ProfileRole,
} from "@/lib/user-management/provision-erp-account";
import {
  isSameOriginRequest,
  readJsonRequestBody,
} from "@/lib/user-management/request";

type RouteContext = {
  params: Promise<{ userId: string }>;
};

type ProfileSnapshot = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  role: ProfileRole;
  approval_status: string;
  is_active: boolean;
  is_blocked: boolean;
  must_change_password: boolean;
};

type AccountStatus = "active" | "inactive" | "blocked" | "rejected";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProfileRole(value: unknown): value is ProfileRole {
  return value === "user" || value === "admin" || value === "superadmin";
}

function statusFields(status: AccountStatus) {
  switch (status) {
    case "active":
      return { approval_status: "approved", is_active: true, is_blocked: false };
    case "inactive":
      return { approval_status: "approved", is_active: false, is_blocked: false };
    case "blocked":
      return { approval_status: "approved", is_active: true, is_blocked: true };
    case "rejected":
      return { approval_status: "rejected", is_active: true, is_blocked: false };
  }
}

function accountStatus(profile: Pick<
  ProfileSnapshot,
  "approval_status" | "is_active" | "is_blocked"
>): AccountStatus | "pending" {
  if (profile.is_blocked) return "blocked";
  if (!profile.is_active) return "inactive";
  if (profile.approval_status === "rejected") return "rejected";
  if (profile.approval_status !== "approved") return "pending";
  return "active";
}

function erpStatus(profile: Pick<
  ProfileSnapshot,
  "approval_status" | "is_active" | "is_blocked"
>): ErpAccountStatus {
  return profile.approval_status === "approved" &&
    profile.is_active &&
    !profile.is_blocked
    ? "Active"
    : "Inactive";
}

async function syncErpAccount(profile: ProfileSnapshot): Promise<void> {
  await ensureErpAccount({
    authUserId: profile.id,
    profileRole: profile.role,
    status: erpStatus(profile),
    isBlocked: profile.is_blocked,
    email: profile.email,
    firstName: profile.first_name,
    lastName: profile.last_name,
  });
}

async function restoreAccount(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  previous: ProfileSnapshot,
  attempted: ProfileSnapshot,
  authEmail: string,
  restoreAuthEmail: boolean,
): Promise<boolean> {
  let restored = true;

  if (restoreAuthEmail) {
    try {
      const { error } = await supabase.auth.admin.updateUserById(previous.id, {
        email: authEmail,
        email_confirm: true,
      });
      if (error) {
        restored = false;
        console.error("User Management Auth email rollback failed.", {
          code: error.code,
          status: error.status,
        });
      }
    } catch (error) {
      restored = false;
      console.error("User Management Auth email rollback failed.", {
        message: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }

  let query = supabase
    .from("profiles")
    .update({
      first_name: previous.first_name,
      last_name: previous.last_name,
      email: previous.email,
      role: previous.role,
      approval_status: previous.approval_status,
      is_active: previous.is_active,
      is_blocked: previous.is_blocked,
    })
    .eq("id", previous.id)
    .eq("role", attempted.role)
    .eq("email", attempted.email)
    .eq("approval_status", attempted.approval_status)
    .eq("is_active", attempted.is_active)
    .eq("is_blocked", attempted.is_blocked);
  query = attempted.first_name === null
    ? query.is("first_name", null)
    : query.eq("first_name", attempted.first_name);
  query = attempted.last_name === null
    ? query.is("last_name", null)
    : query.eq("last_name", attempted.last_name);

  const { data, error } = await query.select("id").maybeSingle();
  if (error || !data) {
    restored = false;
    console.error("User Management profile rollback failed.", {
      code: error?.code,
      profileFound: Boolean(data),
    });
  }

  if (data) {
    try {
      await syncErpAccount(previous);
    } catch (error) {
      restored = false;
      console.error("User Management ERP rollback failed.", {
        userId: previous.id,
        message: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }

  return restored;
}

export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const result = await getUserManagementActor();
  if (!result.actor) {
    return Response.json(
      { error: result.error },
      { status: result.status },
    );
  }

  if (!isSameOriginRequest(request)) {
    return Response.json(
      { error: "User update request origin is not allowed." },
      { status: 403 },
    );
  }

  const { userId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    return Response.json({ error: "Invalid user ID." }, { status: 400 });
  }

  const body = await readJsonRequestBody(request);
  if (!isRecord(body)) {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const supabase = getSupabaseAdminClient();
  const { data, error: profileError } = await supabase
    .from("profiles")
    .select("id, first_name, last_name, email, role, approval_status, is_active, is_blocked, must_change_password")
    .eq("id", userId)
    .maybeSingle();

  if (profileError) {
    console.error("User Management target lookup failed.", {
      code: profileError.code,
    });
    return Response.json(
      { error: "Could not verify the selected user." },
      { status: 502 },
    );
  }
  if (!data) {
    return Response.json({ error: "User not found." }, { status: 404 });
  }
  if (!isProfileRole(data.role)) {
    return Response.json({ error: "The selected account has an invalid role." }, { status: 409 });
  }

  const profile: ProfileSnapshot = { ...data };
  if (!canManageProfile(result.actor, profile)) {
    return Response.json(
      { error: "You are not allowed to manage this account." },
      { status: 403 },
    );
  }
  if (profile.approval_status === "pending") {
    return Response.json(
      { error: "Pending accounts must be managed through account approvals." },
      { status: 409 },
    );
  }

  const keys = Object.keys(body);
  let changes: Partial<Omit<ProfileSnapshot, "id" | "must_change_password">>;
  const isFullEdit =
    keys.length === 5 &&
    ["firstName", "lastName", "email", "role", "status"].every((key) =>
      Object.hasOwn(body, key),
    );

  if (isFullEdit) {
    const firstName = typeof body.firstName === "string" ? body.firstName.trim() : "";
    const lastName = typeof body.lastName === "string" ? body.lastName.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (
      !firstName ||
      firstName.length > 80 ||
      !lastName ||
      lastName.length > 80 ||
      !email ||
      email.length > 320 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return Response.json(
        { error: "Enter valid names and email; names must be up to 80 characters." },
        { status: 400 },
      );
    }
    if (!isProfileRole(body.role)) {
      return Response.json({ error: "Select a valid account role." }, { status: 400 });
    }
    if (
      body.status !== "active" &&
      body.status !== "inactive" &&
      body.status !== "blocked" &&
      body.status !== "rejected"
    ) {
      return Response.json({ error: "Select a valid account status." }, { status: 400 });
    }
    if (result.actor.role === "admin" && body.role !== "user") {
      return Response.json({ error: "Admins may only assign the User role." }, { status: 403 });
    }
    changes = {
      first_name: firstName,
      last_name: lastName,
      email,
      role: body.role,
      ...statusFields(body.status),
    };
  } else if (
    keys.length === 2 &&
    Object.hasOwn(body, "firstName") &&
    Object.hasOwn(body, "lastName") &&
    typeof body.firstName === "string" &&
    typeof body.lastName === "string"
  ) {
    const firstName = body.firstName.trim();
    const lastName = body.lastName.trim();
    if (!firstName || firstName.length > 80 || !lastName || lastName.length > 80) {
      return Response.json(
        { error: "Names must be between 1 and 80 characters." },
        { status: 400 },
      );
    }
    changes = { first_name: firstName, last_name: lastName };
  } else if (
    keys.length === 1 &&
    keys[0] === "isBlocked" &&
    typeof body.isBlocked === "boolean"
  ) {
    changes = { is_blocked: body.isBlocked };
  } else {
    return Response.json(
      { error: "Only complete account edits or block/unblock changes are allowed." },
      { status: 400 },
    );
  }

  const nextProfile: ProfileSnapshot = { ...profile, ...changes };
  const isSelf = profile.id === result.actor.id;
  if (isSelf && result.actor.role === "superadmin" && nextProfile.is_blocked) {
    return Response.json(
      { error: "A Superadmin cannot block their own account." },
      { status: 403 },
    );
  }

  const remainsActiveSuperadmin =
    nextProfile.role === "superadmin" &&
    nextProfile.approval_status === "approved" &&
    nextProfile.is_active &&
    !nextProfile.is_blocked;
  const wasActiveSuperadmin =
    profile.role === "superadmin" &&
    profile.approval_status === "approved" &&
    profile.is_active &&
    !profile.is_blocked;
  if (wasActiveSuperadmin && !remainsActiveSuperadmin) {
    const isLast = await isLastActiveSuperadmin(profile.id);
    if (isLast === null) {
      return Response.json(
        { error: "Could not verify Superadmin safety. Action blocked." },
        { status: 503 },
      );
    }
    if (isLast) {
      return Response.json(
        { error: LAST_SUPERADMIN_MESSAGE },
        { status: 409 },
      );
    }
  }

  let authEmail = "";
  try {
    const { data, error } = await supabase.auth.admin.getUserById(userId);
    const currentAuthEmail = data?.user?.email?.trim().toLowerCase();
    if (error || !currentAuthEmail) {
      console.error("User Management Auth account lookup failed.", {
        code: error?.code,
        status: error?.status,
      });
      return Response.json(
        { error: "Could not verify the selected Auth account." },
        { status: 502 },
      );
    }
    authEmail = currentAuthEmail;
  } catch (error) {
    console.error("User Management Auth account lookup failed.", {
      message: error instanceof Error ? error.message : "Unknown error",
    });
    return Response.json(
      { error: "Could not verify the selected Auth account." },
      { status: 502 },
    );
  }

  let updateQuery = supabase
    .from("profiles")
    .update(changes)
    .eq("id", profile.id)
    .eq("role", profile.role)
    .eq("email", profile.email)
    .eq("approval_status", profile.approval_status)
    .eq("is_active", profile.is_active)
    .eq("is_blocked", profile.is_blocked);
  updateQuery = profile.first_name === null
    ? updateQuery.is("first_name", null)
    : updateQuery.eq("first_name", profile.first_name);
  updateQuery = profile.last_name === null
    ? updateQuery.is("last_name", null)
    : updateQuery.eq("last_name", profile.last_name);

  const { data: updatedProfile, error: updateError } = await updateQuery
    .select("id")
    .maybeSingle();

  if (updateError) {
    let rollbackVerified = true;
    console.error("User Management profile update failed.", {
      code: updateError.code,
    });
    if (updateError.code !== "23514" && updateError.code !== "23505") {
      rollbackVerified = await restoreAccount(
        supabase,
        profile,
        nextProfile,
        authEmail,
        false,
      );
    }
    if (updateError.code === "23514") {
      return Response.json(
        { error: LAST_SUPERADMIN_MESSAGE },
        { status: 409 },
      );
    }
    return Response.json(
      {
        error: updateError.code === "23505"
          ? "That email address is already in use."
          : !rollbackVerified
            ? "Could not save this account and rollback could not be verified. Have another Superadmin retry this account edit."
          : "Could not save this account. Please try again.",
      },
      { status: updateError.code === "23505" ? 409 : 502 },
    );
  }
  if (!updatedProfile) {
    return Response.json(
      { error: "This account changed while you were editing. Reload and try again." },
      { status: 409 },
    );
  }

  try {
    await syncErpAccount(nextProfile);
  } catch (syncError) {
    console.error("User Management ERP synchronization failed.", {
      userId,
      profileRole: nextProfile.role,
      message: syncError instanceof Error ? syncError.message : "Unknown error",
    });
    const restored = await restoreAccount(
      supabase,
      profile,
      nextProfile,
      authEmail,
      false,
    );
    return Response.json(
      {
        error: restored
          ? "ERP synchronization failed; the previous account data was restored. Please retry."
          : "ERP synchronization failed and rollback could not be verified. Have another Superadmin retry this account edit.",
      },
      { status: 502 },
    );
  }

  if (authEmail !== nextProfile.email) {
    let authUpdateError: { code?: string; status?: number } | null = null;
    try {
      const { error } = await supabase.auth.admin.updateUserById(
        userId,
        { email: nextProfile.email, email_confirm: true },
      );
      authUpdateError = error;
    } catch (error) {
      authUpdateError = { code: "unknown" };
      console.error("User Management Auth email update threw.", {
        message: error instanceof Error ? error.message : "Unknown error",
      });
    }
    if (authUpdateError) {
      console.error("User Management Auth email update failed.", {
        code: authUpdateError.code,
        status: authUpdateError.status,
      });
      const restored = await restoreAccount(
        supabase,
        profile,
        nextProfile,
        authEmail,
        true,
      );
      return Response.json(
        {
          error: authUpdateError.code === "email_exists"
            ? restored
              ? "That email address is already in use."
              : "That email address is already in use, but account rollback could not be verified. Have another Superadmin retry this account edit."
            : restored
              ? "Auth email update failed; the previous account data was restored. Please retry."
              : "Auth email update failed and rollback could not be verified. Have another Superadmin retry this account edit.",
        },
        { status: authUpdateError.code === "email_exists" && restored ? 409 : 502 },
      );
    }
  }

  return Response.json(
    {
      success: true,
      self: isSelf,
      role: nextProfile.role,
      status: accountStatus(nextProfile),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
