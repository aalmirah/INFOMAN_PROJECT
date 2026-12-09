import { getUserManagementActor } from "@/lib/auth/user-management";
import {
  hasAccessForSelectedActions,
  hasExpectedRightsCounts,
  isIdList,
  isModuleAccessRight,
  isRecord,
  isRightId,
  isRightsModuleCode,
  MODULE_ACCESS_CODES,
  RIGHTS_ACTION_COUNTS,
  RIGHTS_MODULE_CODES,
  type RightsModule,
  type RightsModuleCode,
} from "@/lib/user-management/rights";
import { isSameOriginRequest, readJsonRequestBody } from "@/lib/user-management/request";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

type RouteContext = { params: Promise<{ userId: string }> };
type Actor = { id: string; role: "admin" | "superadmin" };
type TargetRole = "user";
type ModuleRow = { module_id: number; code: RightsModuleCode; name: string };
type RightRow = {
  right_id: number;
  module_id: number;
  code: string;
  action: string;
  label: string;
};
type PermissionRow = { right_id: number };

function isTargetRole(value: unknown): value is TargetRole {
  return value === "user";
}

function isModuleRow(value: unknown): value is ModuleRow {
  return isRecord(value) && isRightId(value.module_id) &&
    isRightsModuleCode(value.code) && typeof value.name === "string";
}

function isRightRow(value: unknown): value is RightRow {
  return isRecord(value) && isRightId(value.right_id) && isRightId(value.module_id) &&
    typeof value.code === "string" && typeof value.action === "string" &&
    typeof value.label === "string" && value.label.trim().length > 0;
}

function isPermissionRow(value: unknown): value is PermissionRow {
  return isRecord(value) && isRightId(value.right_id);
}

function logCatalogueValidation(category: string, details: Record<string, unknown>) {
  console.error("Rights catalogue validation failed.", { category, ...details });
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function authorizeTarget(actor: Actor, userId: string) {
  if (actor.id === userId) {
    return { error: "You cannot manage your own rights.", status: 403 } as const;
  }

  const supabase = getSupabaseAdminClient();
  const { data: profile, error } = await supabase.from("profiles")
    .select("id, role, approval_status, is_active, is_blocked, must_change_password")
    .eq("id", userId).maybeSingle();

  if (error) {
    console.error("Rights target lookup failed.", { code: error.code });
    return { error: "Could not verify the selected user.", status: 502 } as const;
  }

  if (!profile) return { error: "User not found.", status: 404 } as const;

  if (!isTargetRole(profile.role)) {
    return { error: "You cannot manage this user's rights.", status: 403 } as const;
  }

  const activeEligible =
    profile.approval_status === "approved" &&
    profile.is_active === true &&
    profile.is_blocked === false &&
    typeof profile.must_change_password === "boolean";

  const blockedUserEligible =
    profile.role === "user" &&
    profile.approval_status === "approved" &&
    profile.is_active === true &&
    profile.is_blocked === true &&
    typeof profile.must_change_password === "boolean";

  if (!activeEligible && !blockedUserEligible) {
    return { error: "Rights are available only for eligible active accounts.", status: 403 } as const;
  }

  return { role: profile.role, blockedUser: blockedUserEligible } as const;
}

async function getLinkedAccount(userId: string, role: string, blockedUser = false) {
  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase.from("app_user")
    .select("user_id, role_id, status, is_blocked")
    .eq("auth_user_id", userId).maybeSingle();

  if (error) {
    console.error("Rights ERP account lookup failed.", { code: error.code });
    return null;
  }

  if (!isRecord(data) || !isRightId(data.user_id) || !isRightId(data.role_id)) {
    return null;
  }

  const activeLinkedAccount = data.status === "Active" && data.is_blocked === false;
  const blockedLinkedUser =
    blockedUser && role === "user" &&
    data.status === "Inactive" && data.is_blocked === true;

  if (!activeLinkedAccount && !blockedLinkedUser) return null;

  const { data: erpRole, error: roleError } = await supabase.from("role")
    .select("name, status").eq("role_id", data.role_id).maybeSingle();

  if (roleError) {
    console.error("Rights ERP role lookup failed.", { code: roleError.code });
    return null;
  }

  if (!isRecord(erpRole) || typeof erpRole.name !== "string" ||
      erpRole.name.toLowerCase() !== role || erpRole.status !== "Active") {
    return null;
  }

  return data.user_id;
}

async function loadCatalogue(): Promise<RightsModule[] | null> {
  const supabase = getSupabaseAdminClient();

  const { data: modules, error: modulesError } = await supabase.from("module")
    .select("module_id, code, name").in("code", [...RIGHTS_MODULE_CODES])
    .eq("status", "Active").order("sort_order");

  if (modulesError) {
    logCatalogueValidation("module_query", { errorCode: modulesError.code });
    return null;
  }

  if (!Array.isArray(modules)) {
    logCatalogueValidation("active_module_rows", { reason: "not_array" });
    return null;
  }

  const validModules = modules.filter(isModuleRow);
  const invalidModules = modules.filter((moduleEntry) => !isModuleRow(moduleEntry));

  if (invalidModules.length > 0) {
    const moduleCodes = modules.map((moduleEntry) =>
      isRecord(moduleEntry) && isRightsModuleCode(moduleEntry.code)
        ? moduleEntry.code
        : "unknown",
    );

    logCatalogueValidation("active_module_rows", {
      invalidRowCount: invalidModules.length,
      moduleCodes,
    });
    return null;
  }

  const moduleCodes = validModules.map((moduleEntry) => moduleEntry.code);
  const missingModuleCodes = RIGHTS_MODULE_CODES.filter((code) => !moduleCodes.includes(code));
  const duplicateModuleCodes = [...new Set(
    moduleCodes.filter((code, index) => moduleCodes.indexOf(code) !== index),
  )];

  if (
    validModules.length !== RIGHTS_MODULE_CODES.length ||
    missingModuleCodes.length > 0 ||
    duplicateModuleCodes.length > 0
  ) {
    logCatalogueValidation("active_module_count_or_codes", {
      expectedCount: RIGHTS_MODULE_CODES.length,
      actualCount: validModules.length,
      missingModuleCodes,
      duplicateModuleCodes,
    });
    return null;
  }

  const { data: rights, error: rightsError } = await supabase.from("rights")
    .select("right_id, module_id, code, action, label")
    .in("module_id", validModules.map((moduleEntry) => moduleEntry.module_id))
    .eq("status", "Active")
    .order("sort_order");

  if (rightsError) {
    logCatalogueValidation("rights_query", {
      errorCode: rightsError.code,
      moduleCodes,
    });
    return null;
  }

  if (!Array.isArray(rights)) {
    logCatalogueValidation("rights_rows", { reason: "not_array", moduleCodes });
    return null;
  }

  const invalidRights = rights.filter((right) => !isRightRow(right));

  if (invalidRights.length > 0) {
    const moduleCodesById = new Map(
      validModules.map((moduleEntry) => [moduleEntry.module_id, moduleEntry.code]),
    );

    const invalidModuleCodes = [...new Set(invalidRights.map((right) => {
      if (isRecord(right) && isRightId(right.module_id)) {
        return moduleCodesById.get(right.module_id) ?? "unknown";
      }
      return "unknown";
    }))];

    logCatalogueValidation("rights_rows", {
      invalidRowCount: invalidRights.length,
      moduleCodes: invalidModuleCodes,
    });
    return null;
  }

  const result: RightsModule[] = [];

  for (const moduleRow of validModules) {
    const moduleRights = rights.filter((right) => right.module_id === moduleRow.module_id);

    const accessRights = moduleRights.filter((right) =>
      isModuleAccessRight(moduleRow.code, right.code, right.action),
    );

    if (accessRights.length !== 1) {
      const candidates = moduleRights
        .filter((right) =>
          MODULE_ACCESS_CODES[moduleRow.code].includes(right.code) ||
          right.action === "ACCESS",
        )
        .map((right) => ({ code: right.code, action: right.action }));

      logCatalogueValidation("module_access_count_code_action", {
        moduleCode: moduleRow.code,
        recognizedAccessCount: accessRights.length,
        candidates,
      });
      return null;
    }

    result.push({
      code: moduleRow.code,
      name: moduleRow.name,
      access: { id: accessRights[0].right_id, label: "Module Access" },
      rights: moduleRights
        .filter((right) => !isModuleAccessRight(moduleRow.code, right.code, right.action))
        .map((right) => ({ id: right.right_id, label: right.label })),
    });

    const expectedActionCount = RIGHTS_ACTION_COUNTS[moduleRow.code];
    const actualActionCount = moduleRights.length - accessRights.length;

    const actionCountValid = Array.isArray(expectedActionCount)
      ? expectedActionCount.includes(actualActionCount)
      : expectedActionCount === actualActionCount;

    if (!actionCountValid) {
      logCatalogueValidation("action_right_count", {
        moduleCode: moduleRow.code,
        expectedCount: expectedActionCount,
        actualCount: actualActionCount,
      });
      return null;
    }
  }

  const allIds = result.flatMap((moduleEntry) => [
    moduleEntry.access.id,
    ...moduleEntry.rights.map((right) => right.id),
  ]);

  if (new Set(allIds).size !== allIds.length) {
    const occurrences = new Map<number, string[]>();

    for (const moduleEntry of result) {
      for (const rightId of [
        moduleEntry.access.id,
        ...moduleEntry.rights.map((right) => right.id),
      ]) {
        occurrences.set(
          rightId,
          [...(occurrences.get(rightId) ?? []), moduleEntry.code],
        );
      }
    }

    const duplicateModuleCodes = [...occurrences.values()]
      .filter((codes) => codes.length > 1)
      .flat();

    logCatalogueValidation("duplicate_right_ids", {
      moduleCodes: [...new Set(duplicateModuleCodes)],
    });
    return null;
  }

  if (!hasExpectedRightsCounts(result)) {
    logCatalogueValidation("action_right_count", {
      moduleCounts: result.map((moduleEntry) => ({
        moduleCode: moduleEntry.code,
        expectedCount: RIGHTS_ACTION_COUNTS[moduleEntry.code],
        actualCount: moduleEntry.rights.length,
      })),
    });
    return null;
  }

  return result;
}

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  const result = await getUserManagementActor();

  if (!result.actor) {
    return Response.json({ error: result.error }, { status: result.status });
  }

  if (process.env.DEV07_RIGHTS_MANAGEMENT_ENABLED !== "true") {
    return Response.json({ error: "Rights Management is not enabled." }, { status: 503 });
  }

  const { userId } = await context.params;

  if (!isUuid(userId)) {
    return Response.json({ error: "Invalid user ID." }, { status: 400 });
  }

  const target = await authorizeTarget(result.actor, userId);

  if ("error" in target) {
    return Response.json({ error: target.error }, { status: target.status });
  }

  const [actorId, targetId, modules] = await Promise.all([
    getLinkedAccount(result.actor.id, result.actor.role),
    getLinkedAccount(userId, target.role, target.blockedUser),
    loadCatalogue(),
  ]);

  if (actorId === null || targetId === null) {
    return Response.json(
      { error: "Rights Management requires eligible, linked ERP accounts. Contact an administrator." },
      { status: 503 },
    );
  }

  if (!modules) {
    console.error("Rights catalogue is incomplete or invalid.");
    return Response.json({ error: "The rights catalogue is unavailable." }, { status: 503 });
  }

  const catalogue = modules.flatMap((moduleEntry) => [
    moduleEntry.access.id,
    ...moduleEntry.rights.map((right) => right.id),
  ]);

  const { data, error } = await getSupabaseAdminClient().from("user_permission")
    .select("right_id").eq("user_id", targetId).eq("status", "Active")
    .in("right_id", catalogue);

  if (error || !Array.isArray(data) || !data.every(isPermissionRow)) {
    console.error("Rights assignments lookup failed.", { code: error?.code });
    return Response.json({ error: "Could not load permissions." }, { status: 502 });
  }

  const selected = data.map((row) => row.right_id);

  if (!isIdList(selected) || selected.some((id) => !catalogue.includes(id))) {
    console.error("Rights assignments returned invalid data.");
    return Response.json({ error: "Could not load permissions." }, { status: 502 });
  }

  return Response.json({ modules, selected }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  const result = await getUserManagementActor();

  if (!result.actor) {
    return Response.json({ error: result.error }, { status: result.status });
  }

  if (!isSameOriginRequest(request)) {
    return Response.json({ error: "Rights request origin is not allowed." }, { status: 403 });
  }

  if (process.env.DEV07_RIGHTS_MANAGEMENT_ENABLED !== "true") {
    return Response.json({ error: "Rights Management is not enabled." }, { status: 503 });
  }

  const { userId } = await context.params;

  if (!isUuid(userId)) {
    return Response.json({ error: "Invalid user ID." }, { status: 400 });
  }

  const body = await readJsonRequestBody(request);

  if (!isRecord(body) || Object.keys(body).length !== 3 ||
      !isIdList(body.catalogue) || !isIdList(body.expected) || !isIdList(body.selected)) {
    return Response.json({ error: "Invalid rights selection." }, { status: 400 });
  }

  const { catalogue, expected, selected } = body;

  if (expected.some((id) => !catalogue.includes(id)) ||
      selected.some((id) => !catalogue.includes(id))) {
    return Response.json({ error: "Invalid rights selection." }, { status: 400 });
  }

  const target = await authorizeTarget(result.actor, userId);

  if ("error" in target) {
    return Response.json({ error: target.error }, { status: target.status });
  }

  const modules = await loadCatalogue();

  if (!modules) {
    console.error("Rights catalogue is incomplete or invalid.");
    return Response.json({ error: "The rights catalogue is unavailable." }, { status: 503 });
  }

  if (!hasAccessForSelectedActions(modules, selected)) {
    return Response.json({
      error: "Module Access is required for selected action permissions.",
    }, { status: 400 });
  }

  const { data, error } = await getSupabaseAdminClient().rpc("dev07_save_user_permissions", {
    p_actor_auth_id: result.actor.id,
    p_target_auth_id: userId,
    p_catalogue: catalogue,
    p_expected: expected,
    p_selected: selected,
  });

  if (error) {
    console.error("Rights save failed.", { code: error.code, message: error.message });

    if (error.message === "Action permissions require Module Access") {
      return Response.json({
        error: "Module Access is required for selected action permissions.",
      }, { status: 400 });
    }

    if (error.message === "Permissions changed; reload before saving" ||
        error.message === "Rights catalogue changed; reload before saving") {
      return Response.json({
        error: "Rights changed. Close and reopen the dialog before saving.",
      }, { status: 409 });
    }

    return Response.json({
      error: "Could not save rights. Contact an administrator.",
    }, { status: 503 });
  }

  if (typeof data !== "number" || !Number.isSafeInteger(data) || data < 0) {
    console.error("Rights save returned an invalid result.");
    return Response.json({ error: "Could not verify the rights save." }, { status: 502 });
  }

  return Response.json({ changed: data }, {
    headers: { "Cache-Control": "no-store" },
  });
}