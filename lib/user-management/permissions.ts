export type UserManagementActor = {
  id: string;
  role: "admin" | "superadmin";
};

export type ManagedProfile = {
  id: string;
  role: string;
  rightsEligible?: boolean;
};

export function canManageProfile(
  actor: UserManagementActor,
  profile: ManagedProfile,
): boolean {
  if (actor.role === "superadmin") {
    return (
      profile.role === "user" ||
      profile.role === "admin" ||
      profile.role === "superadmin"
    );
  }
  return profile.id !== actor.id && profile.role === "user";
}

export function canShowRightsButton(
  actor: UserManagementActor,
  profile: ManagedProfile,
): boolean {
  return (
    profile.id !== actor.id &&
    profile.role === "user" &&
    profile.rightsEligible === true &&
    canManageProfile(actor, profile)
  );
}
