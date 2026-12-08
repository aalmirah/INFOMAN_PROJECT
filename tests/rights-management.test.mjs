import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const actorId = "11111111-1111-4111-8111-111111111111";
const targetId = "22222222-2222-4222-8222-222222222222";
const moduleSpecs = [
  ["CUSTOMER", "Customer", "customers.view", "VIEW", [["customers.add", "Add Customer"], ["customers.edit", "Edit Customer"], ["customers.delete", "Delete Customer"]]],
  ["PRODUCT", "Product", "products.access", "ACCESS", Array.from({ length: 6 }, (_, index) => [`products.action_${index}`, `Product action ${index}`])],
  ["HR", "Human Resources", "hr.access", "ACCESS", Array.from({ length: 13 }, (_, index) => [`hr.action_${index}`, `HR action ${index}`])],
  ["SALES", "Sales", "sales.access", "ACCESS", Array.from({ length: 7 }, (_, index) => [`sales.action_${index}`, `Sales action ${index}`])],
  ["REPORTS", "Reports", "reports.access", "ACCESS", Array.from({ length: 7 }, (_, index) => [`reports.action_${index}`, `Report action ${index}`])],
];
const modules = moduleSpecs.map(([code, name], index) => ({
  module_id: index + 1,
  code,
  name,
  status: "Active",
}));
let nextRight = 1;
const rights = moduleSpecs.flatMap(([, , accessCode, accessAction, actions], index) => {
  const module_id = index + 1;
  const accessId = nextRight++;
  return [
    {
      right_id: accessId,
      module_id,
      code: accessCode,
      action: accessAction,
      label: "Module Access",
      status: "Active",
    },
    ...actions.map(([code, label]) => ({
      right_id: nextRight++,
      module_id,
      code,
      action: "ACTION",
      label,
      status: "Active",
    })),
  ];
});

function compile(path, dependencies, context = {}) {
  const source = fs.readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require: (name) => {
      if (!Object.hasOwn(dependencies, name)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    ...context,
  });
  return exports;
}

function setup({ actorRole = "admin", targetRole = "user", enabled = true,
  targetChanges = {}, actorAccountChanges = {}, targetAccountChanges = {}, moduleRows = modules,
  rightRows = rights, rpcError = null, linked = true, actor = true } = {}) {
  const calls = [];
  const profile = {
    id: targetId,
    role: targetRole,
    approval_status: "approved",
    is_active: true,
    is_blocked: false,
    must_change_password: false,
    ...targetChanges,
  };
  const roleId = { user: 1, admin: 2, superadmin: 3 };
  const account = (authId, role) => ({
    auth_user_id: authId,
    user_id: authId === actorId ? 10 : 20,
    role_id: roleId[role],
    status: "Active",
    is_blocked: false,
    must_set_password: false,
  });
  const tables = {
    profiles: [profile],
    app_user: linked ? [
      { ...account(actorId, actorRole), ...actorAccountChanges },
      { ...account(targetId, targetRole), ...targetAccountChanges },
    ] : [],
    role: [
      { role_id: 1, name: "User", status: "Active" },
      { role_id: 2, name: "Admin", status: "Active" },
      { role_id: 3, name: "Superadmin", status: "Active" },
    ],
    module: moduleRows,
    rights: rightRows,
    user_permission: [
      { user_id: 20, right_id: 1, status: "Active" },
      { user_id: 20, right_id: 2, status: "Inactive" },
    ],
  };

  const supabase = {
    from(table) {
      calls.push({ table });
      let rows = tables[table];
      assert.ok(rows, `Unexpected table ${table}`);
      const query = {
        select() { return this; },
        eq(column, value) { rows = rows.filter((row) => row[column] === value); return this; },
        in(column, values) { rows = rows.filter((row) => values.includes(row[column])); return this; },
        order() { return this; },
        async maybeSingle() { return { data: rows[0] ?? null, error: null }; },
        then(resolve, reject) { return Promise.resolve({ data: rows, error: null }).then(resolve, reject); },
      };
      return query;
    },
    async rpc(name, args) {
      calls.push({ rpc: name, args: JSON.parse(JSON.stringify(args)) });
      return rpcError ? { data: null, error: rpcError } : { data: 2, error: null };
    },
  };
  const rightsLibrary = compile("../lib/user-management/rights.ts", {}, { Set });
  const route = compile("../app/api/user-management/[userId]/rights/route.ts", {
    "@/lib/auth/user-management": {
      getUserManagementActor: async () => actor &&
        (actorRole === "admin" || actorRole === "superadmin")
        ? { actor: { id: actorId, role: actorRole } }
        : { actor: null, error: "Administrator access is required.", status: 403 },
    },
    "@/lib/user-management/rights": rightsLibrary,
    "@/lib/user-management/request": {
      isSameOriginRequest: (request) => request.headers.get("origin") === "http://localhost",
      readJsonRequestBody: (request) => request.json(),
    },
    "@/lib/supabase/admin": { getSupabaseAdminClient: () => supabase },
  }, {
    Response,
    process: { env: { DEV07_RIGHTS_MANAGEMENT_ENABLED: enabled ? "true" : "false" } },
    console: { error() {} },
  });
  return { ...route, calls };
}

const context = { params: Promise.resolve({ userId: targetId }) };
const getRequest = () => new Request(`http://localhost/api/user-management/${targetId}/rights`);
const putRequest = (body, origin = "http://localhost") => new Request(
  `http://localhost/api/user-management/${targetId}/rights`,
  { method: "PUT", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) },
);
const selection = {
  catalogue: rights.map((right) => right.right_id),
  expected: [1],
  selected: [1, 2],
};

const moduleAccessRights = modules.map((moduleRow) => {
  const moduleRights = rights.filter((right) => right.module_id === moduleRow.module_id);
  const access = moduleRights.find((right) =>
    right.action === "ACCESS" ||
    (moduleRow.code === "CUSTOMER" &&
      right.code === "customers.view" && right.action === "VIEW"),
  );
  const action = moduleRights.find((right) => right.right_id !== access?.right_id);
  assert.ok(access && action, `${moduleRow.code} needs an access and action fixture`);
  return {
    accessId: access.right_id,
    actionIds: moduleRights
      .filter((right) => right.right_id !== access.right_id)
      .map((right) => right.right_id),
  };
});

test("disabled and unauthorized requests cannot access the database", async () => {
  for (const options of [{ enabled: false }, { actor: false }]) {
    const route = setup(options);
    const response = await route.GET(getRequest(), context);
    assert.equal(response.status, options.enabled === false ? 503 : 403);
    assert.equal(route.calls.length, 0);
  }
});

test("Regular Users cannot view or change anyone's rights", async () => {
  const route = setup({ actorRole: "user" });
  const view = await route.GET(getRequest(), context);
  const save = await route.PUT(putRequest(selection), context);
  assert.equal(view.status, 403);
  assert.equal(save.status, 403);
  assert.equal(route.calls.length, 0);
});

test("Admin cannot manage Admin or ineligible User rights", async () => {
  for (const options of [
    { targetRole: "admin" },
    {
      targetRole: "admin",
      targetChanges: { is_blocked: true },
      targetAccountChanges: { status: "Inactive", is_blocked: true },
    },
    { targetRole: "superadmin" },
    { targetChanges: { is_active: false } },
    { targetChanges: { approval_status: "rejected" } },
    { targetChanges: { must_change_password: null } },
  ]) {
    const route = setup(options);
    const response = await route.GET(getRequest(), context);
    assert.equal(response.status, 403);
    assert.ok(!route.calls.some((call) => call.table === "user_permission"));
  }
});

test("blocked Users retain their assigned rights for authorized Admins and Superadmins", async () => {
  for (const actorRole of ["admin", "superadmin"]) {
    const route = setup({
      actorRole,
      targetChanges: { is_blocked: true },
      targetAccountChanges: { status: "Inactive", is_blocked: true },
    });
    const response = await route.GET(getRequest(), context);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(body.selected, [1]);
    assert.deepEqual(body.modules.map((module) => module.rights.length), [3, 6, 13, 7, 7]);
    assert.equal(body.modules[0].access.id, 1);

    const save = await route.PUT(putRequest(selection), context);
    assert.equal(save.status, 200);
    assert.ok(route.calls.some((call) => call.rpc === "dev07_save_user_permissions"));
  }
});

test("GET loads the five modules and active permissions through the UUID link", async () => {
  const route = setup();
  const response = await route.GET(getRequest(), context);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.modules.map((module) => module.rights.length), [3, 6, 13, 7, 7]);
  assert.equal(body.modules[0].access.id, 1);
  assert.deepEqual(body.selected, [1]);
  assert.equal(Object.hasOwn(body, "readOnly"), false);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("Admin and Superadmin can view and save rights for regular Users", async () => {
  for (const actorRole of ["admin", "superadmin"]) {
    const route = setup({
      actorRole,
      targetChanges: { must_change_password: true },
    });
    const view = await route.GET(getRequest(), context);
    const viewBody = await view.json();
    assert.equal(view.status, 200);
    assert.equal(viewBody.selected.includes(1), true);

    const save = await route.PUT(putRequest(selection), context);
    assert.equal(save.status, 200);
    assert.ok(route.calls.some((call) =>
      call.rpc === "dev07_save_user_permissions" &&
      call.args.p_actor_auth_id === actorId &&
      call.args.p_target_auth_id === targetId));
  }
});

test("unlinked accounts fail closed and privileged-role targets are denied", async () => {
  const missing = await setup({ linked: false }).GET(getRequest(), context);
  assert.equal(missing.status, 503);
  for (const actorRole of ["admin", "superadmin"]) {
    for (const targetRole of ["admin", "superadmin"]) {
      const route = setup({ actorRole, targetRole });
      assert.equal((await route.GET(getRequest(), context)).status, 403);
      assert.equal((await route.PUT(putRequest(selection), context)).status, 403);
      assert.ok(!route.calls.some((call) => call.table === "user_permission"));
      assert.ok(!route.calls.some((call) => call.rpc));
    }
  }
});

test("incomplete catalogue and mismatched target role fail closed", async () => {
  const missingModule = setup({ moduleRows: modules.slice(0, 4) });
  assert.equal((await missingModule.GET(getRequest(), context)).status, 503);
  const missingRight = setup({ rightRows: rights.slice(1) });
  assert.equal((await missingRight.GET(getRequest(), context)).status, 503);
  const misplacedRight = setup({
    rightRows: rights.map((right) =>
      right.right_id === 5 ? { ...right, module_id: 1 } : right),
  });
  assert.equal((await misplacedRight.GET(getRequest(), context)).status, 503);
  const mismatchedRole = setup({ targetAccountChanges: { role_id: 2 } });
  assert.equal((await mismatchedRole.GET(getRequest(), context)).status, 503);
});

test("ERP account password flags do not block rights when profiles are eligible", async () => {
  const route = setup({
    actorAccountChanges: { must_set_password: true },
    targetAccountChanges: { must_set_password: true },
  });
  assert.equal((await route.GET(getRequest(), context)).status, 200);
  assert.equal((await route.PUT(putRequest(selection), context)).status, 200);
});

test("save passes the verified actor and snapshots to the atomic RPC", async () => {
  const route = setup();
  const response = await route.PUT(putRequest(selection), context);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { changed: 2 });
  const rpc = route.calls.find((call) => call.rpc);
  assert.equal(rpc.rpc, "dev07_save_user_permissions");
  assert.deepEqual(rpc.args, {
    p_actor_auth_id: actorId,
    p_target_auth_id: targetId,
    p_catalogue: selection.catalogue,
    p_expected: [1],
    p_selected: [1, 2],
  });
});

test("Module Access alone is valid and every action requires it across all modules", async () => {
  for (const { accessId, actionIds } of moduleAccessRights) {
    const moduleOnly = setup();
    const moduleOnlyResponse = await moduleOnly.PUT(
      putRequest({ ...selection, selected: [accessId] }),
      context,
    );
    assert.equal(moduleOnlyResponse.status, 200);
    assert.deepEqual(
      moduleOnly.calls.find((call) => call.rpc).args.p_selected,
      [accessId],
    );

    for (const actionId of actionIds) {
      const actionOnly = setup();
      const actionOnlyResponse = await actionOnly.PUT(
        putRequest({ ...selection, selected: [actionId] }),
        context,
      );
      assert.equal(actionOnlyResponse.status, 400);
      assert.match((await actionOnlyResponse.json()).error, /Module Access/);
      assert.ok(!actionOnly.calls.some((call) => call.rpc));

      const explicitGrant = setup();
      const explicitGrantResponse = await explicitGrant.PUT(
        putRequest({ ...selection, selected: [accessId, actionId] }),
        context,
      );
      assert.equal(explicitGrantResponse.status, 200);
      assert.deepEqual(
        explicitGrant.calls.find((call) => call.rpc).args.p_selected,
        [accessId, actionId],
      );
    }
  }
});

test("unauthorized or ineligible saves never call the permission RPC", async () => {
  for (const [options, expectedStatus] of [
    [{ enabled: false }, 503],
    [{ actor: false }, 403],
    [{ targetRole: "admin" }, 403],
    [{ targetRole: "superadmin" }, 403],
    [{ targetChanges: { is_active: false } }, 403],
    [{ targetChanges: { approval_status: "rejected" } }, 403],
    [{ targetChanges: { must_change_password: null } }, 403],
  ]) {
    const route = setup(options);
    const response = await route.PUT(putRequest(selection), context);
    assert.equal(response.status, expectedStatus);
    assert.ok(!route.calls.some((call) => call.rpc));
  }
});

test("Neither Admin nor Superadmin can manage their own rights", async () => {
  for (const actorRole of ["admin", "superadmin"]) {
    const route = setup({ actorRole });
    const selfContext = { params: Promise.resolve({ userId: actorId }) };
    const selfRequest = new Request(`http://localhost/api/user-management/${actorId}/rights`);
    const get = await route.GET(selfRequest, selfContext);
    const save = await route.PUT(putRequest(selection), selfContext);
    assert.equal(get.status, 403);
    assert.equal(save.status, 403);
    assert.equal(route.calls.length, 0);
  }
});

test("forward migration restricts rights targets and validates approval actors", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL("../supabase/migration/dev08_user_management_permissions.sql", import.meta.url)),
    "utf8",
  );
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.assert_account_email_admin_or_superadmin/);
  assert.match(migration, /v_actor_profile\.role NOT IN \('admin', 'superadmin'\)/);
  assert.match(migration, /v_actor_profile\.approval_status IS DISTINCT FROM 'approved'/);
  assert.match(migration, /v_actor_profile\.is_active IS DISTINCT FROM true/);
  assert.match(migration, /v_actor_profile\.is_blocked IS DISTINCT FROM false/);
  assert.match(migration, /v_actor_profile\.must_change_password IS DISTINCT FROM false/);
  assert.match(migration, /v_actor\.status IS DISTINCT FROM 'Active'/);
  assert.match(migration, /v_actor\.is_blocked IS DISTINCT FROM false/);
  assert.match(migration, /v_actor_role\.status IS DISTINCT FROM 'Active'/);
  assert.match(migration, /PERFORM public\.assert_account_email_admin_or_superadmin\(p_actor_auth_user_id\)/);
  assert.match(migration, /v_target_profile\.role IS DISTINCT FROM 'user'/);
  assert.doesNotMatch(migration, /CREATE OR REPLACE FUNCTION public\.assert_account_email_superadmin/);
});

test("forward migration restricts rights saving to service_role", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL("../supabase/migration/dev08_user_management_permissions.sql", import.meta.url)),
    "utf8",
  );
  const saveFunction = migration.match(
    /CREATE OR REPLACE FUNCTION public\.dev07_save_user_permissions\([\s\S]*?\$function\$;/,
  )?.[0];
  assert.ok(saveFunction, "rights-saving function must exist in the migration");
  assert.match(saveFunction, /BEGIN\s+IF auth\.role\(\) IS DISTINCT FROM 'service_role' THEN/);
  assert.match(saveFunction, /p_actor_auth_id = p_target_auth_id/);
  assert.match(saveFunction, /v_actor_profile\.role NOT IN \('admin', 'superadmin'\)/);
  assert.match(saveFunction, /v_target_profile\.role IS DISTINCT FROM 'user'/);
  assert.match(
    migration,
    /ALTER FUNCTION public\.dev07_save_user_permissions\(uuid, uuid, bigint\[\], bigint\[\], bigint\[\]\)\s+OWNER TO postgres;/,
  );
  assert.match(
    migration,
    /REVOKE EXECUTE ON FUNCTION public\.dev07_save_user_permissions\(uuid, uuid, bigint\[\], bigint\[\], bigint\[\]\)\s+FROM PUBLIC, anon, authenticated;/,
  );
  assert.match(
    migration,
    /GRANT EXECUTE ON FUNCTION public\.dev07_save_user_permissions\(uuid, uuid, bigint\[\], bigint\[\], bigint\[\]\)\s+TO service_role;/,
  );
  assert.match(saveFunction, /v_target_profile\.role IS DISTINCT FROM 'user'/);
});

test("password eligibility migration relaxes only the target password-setup guard", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL("../supabase/migration/dev11_rights_password_setup_eligibility.sql", import.meta.url)),
    "utf8",
  );
  const previousMigration = fs.readFileSync(
    fileURLToPath(new URL("../supabase/migration/dev08_user_management_permissions.sql", import.meta.url)),
    "utf8",
  );
  const previousFunction = previousMigration.match(
    /CREATE OR REPLACE FUNCTION public\.dev07_save_user_permissions\([\s\S]*?\$function\$;/,
  )?.[0];
  assert.ok(previousFunction, "previous rights-saving function must exist");

  const replacement = previousFunction.replace(
    "OR v_target_profile.must_change_password IS DISTINCT FROM false",
    "OR v_target_profile.must_change_password IS NULL",
  );
  assert.notEqual(replacement, previousFunction);
  assert.match(migration, /pg_get_functiondef/);
  assert.match(migration, /v_target_profile\.must_change_password IS DISTINCT FROM false/);
  assert.match(migration, /v_target_profile\.must_change_password IS NULL/);
  assert.match(migration, /v_actor_profile\.must_change_password IS DISTINCT FROM false/);
  assert.match(migration, /v_target_profile\.role IS DISTINCT FROM ''user''/);
  assert.match(migration, /auth\.role\(\) IS DISTINCT FROM ''service_role''/);
  assert.match(migration, /EXECUTE v_updated_definition/);
});

test("module-access migration preserves action rights and function restrictions", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL("../supabase/migration/dev12_module_access_rights.sql", import.meta.url)),
    "utf8",
  );
  const seed = fs.readFileSync(
    fileURLToPath(new URL("../db/seeds/001_default_roles_modules_rights.sql", import.meta.url)),
    "utf8",
  );
  const catalogueMigration = fs.readFileSync(
    fileURLToPath(new URL("../db/migrations/hope/011_module_access_rights.sql", import.meta.url)),
    "utf8",
  );

  assert.match(seed, /'CUSTOMER_ACCESS', 'CUSTOMER', 'ACCESS', 'Module Access'/);
  assert.match(seed, /'PRODUCT_ACCESS', 'PRODUCT', 'ACCESS', 'Module Access'/);
  assert.match(seed, /'HR_ACCESS', 'HR', 'ACCESS', 'Module Access'/);
  assert.match(seed, /'SALES_ACCESS', 'SALES', 'ACCESS', 'Module Access'/);
  assert.match(seed, /'REPORTS_ACCESS', 'REPORTS', 'ACCESS', 'Module Access'/);
  assert.match(catalogueMigration, /'customers\.view', 'CUSTOMER', 'VIEW'/);
  assert.match(catalogueMigration, /WHEN v_module\.code = 'PRODUCT' THEN 'products\.access'/);
  assert.match(catalogueMigration, /pg_catalog\.lower\(v_module\.code\) \|\| '\.access'/);
  assert.match(catalogueMigration, /v_module\.code \|\| '_ACCESS'/);
  assert.match(catalogueMigration, /Each DEV07 module must have exactly one active Module Access right/);
  assert.match(migration, /code = 'customers\.view'/);
  assert.match(migration, /pg_catalog\.has_function_privilege\('service_role'/);
  assert.match(migration, /has_function_privilege\('authenticated'/);
  assert.match(migration, /SECURITY DEFINER/);
  assert.match(migration, /SET search_path/);
  assert.match(migration, /SET row_security/);
  assert.match(migration, /v_old_catalogue_guard/);
  assert.match(migration, /minimum_action_count, maximum_action_count/);
  assert.match(migration, /selected_with_module_access/);
  assert.match(migration, /EXECUTE v_updated_definition/);
  assert.match(migration, /LOCK TABLE public\.user_permission/);
});

test("action-gate migration rejects action grants and invalid ACCESS codes", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL("../supabase/migration/dev13_module_access_action_gate.sql", import.meta.url)),
    "utf8",
  );
  const priorMigration = fs.readFileSync(
    fileURLToPath(new URL("../supabase/migration/dev12_module_access_rights.sql", import.meta.url)),
    "utf8",
  );
  const priorSelection = priorMigration.match(
    /v_new_selection_check constant text := \$new_selection\$([\s\S]*?)\$new_selection\$;/,
  )?.[1].trim();
  const oldSelection = migration.match(
    /v_old_selection_check constant text := \$old_selection\$([\s\S]*?)\$old_selection\$;/,
  )?.[1].trim();
  const newSelection = migration.match(
    /v_new_selection_check constant text := \$new_selection\$([\s\S]*?)\$new_selection\$;/,
  )?.[1];
  assert.ok(priorSelection && oldSelection);
  assert.ok(newSelection);
  assert.equal(oldSelection, priorSelection);

  const validAccessCodes = [
    ["CUSTOMER", "CUSTOMER_ACCESS", "ACCESS"],
    ["CUSTOMER", "customers.access", "ACCESS"],
    ["CUSTOMER", "customers.view", "VIEW"],
    ["PRODUCT", "PRODUCT_ACCESS", "ACCESS"],
    ["PRODUCT", "products.access", "ACCESS"],
    ["HR", "HR_ACCESS", "ACCESS"],
    ["HR", "hr.access", "ACCESS"],
    ["SALES", "SALES_ACCESS", "ACCESS"],
    ["SALES", "sales.access", "ACCESS"],
    ["REPORTS", "REPORTS_ACCESS", "ACCESS"],
    ["REPORTS", "reports.access", "ACCESS"],
  ];
  const accessCodeRows = Array.from(
    newSelection.matchAll(/\('([^']+)', '([^']+)', '([^']+)'\)/g),
    (match) => match.slice(1),
  );
  assert.deepEqual(accessCodeRows, validAccessCodes);
  for (const invalidCode of [
    ["CUSTOMER", "products.access", "ACCESS"],
    ["PRODUCT", "customers.access", "ACCESS"],
    ["HR", "unknown.access", "ACCESS"],
    ["CUSTOMER", "customers.view", "ACCESS"],
    ["CUSTOMER", "customers.access", "VIEW"],
  ]) {
    assert.equal(
      accessCodeRows.some((validCode) =>
        validCode.every((value, index) => value === invalidCode[index]),
      ),
      false,
      `${invalidCode.join("/")} must not be a Module Access right`,
    );
  }
  assert.match(newSelection, /access_code\.module_code = module\.code/);
  assert.match(newSelection, /access_code\.right_code = action_right\.code/);
  assert.match(newSelection, /access_code\.right_action = action_right\.action/);
  assert.match(newSelection, /access_code\.right_code = module_access\.code/);
  assert.match(newSelection, /access_code\.right_action = module_access\.action/);
  assert.doesNotMatch(newSelection, /action_right\.action = 'ACCESS'/);
  assert.doesNotMatch(newSelection, /module_access\.action = 'ACCESS'/);

  assert.match(priorMigration, /selected_with_module_access/);
  assert.match(migration, /v_old_selection_check/);
  assert.match(migration, /pg_get_functiondef/);
  assert.match(migration, /module_access\.right_id = ANY\(v_selected\)/);
  assert.match(migration, /Action permissions require Module Access/);
  assert.doesNotMatch(newSelection, /selected_with_module_access/);
  assert.match(migration, /SECURITY DEFINER/);
  assert.match(migration, /SET search_path/);
  assert.match(migration, /SET row_security/);
  assert.match(migration, /has_function_privilege\('service_role'/);
  assert.match(migration, /has_function_privilege\('authenticated'/);
  assert.match(migration, /p_actor_auth_id = p_target_auth_id/);
  assert.match(migration, /v_target_profile\.role IS DISTINCT FROM ''user''/);
  assert.match(migration, /pg_advisory_xact_lock\(174545, 7\)/);
  assert.match(migration, /EXECUTE v_updated_definition/);
});

test("save rejects origin and invalid input, and surfaces database conflicts", async () => {
  const route = setup();
  assert.equal((await route.PUT(putRequest(selection, "http://other"), context)).status, 403);
  assert.equal((await route.PUT(putRequest({ ...selection, actor: targetId }), context)).status, 400);
  assert.equal((await route.PUT(putRequest({ ...selection, selected: [2, 2] }), context)).status, 400);
  assert.equal((await route.PUT(putRequest({ ...selection, selected: [Number.MAX_SAFE_INTEGER + 1] }), context)).status, 400);
  assert.equal((await route.PUT(putRequest({ ...selection, selected: [999] }), context)).status, 400);
  assert.ok(!route.calls.some((call) => call.rpc));

  const stale = setup({ rpcError: { code: "P0001", message: "Permissions changed; reload before saving" } });
  assert.equal((await stale.PUT(putRequest(selection), context)).status, 409);
  const unavailable = setup({ rpcError: { code: "PGRST202", message: "Function not found" } });
  assert.equal((await unavailable.PUT(putRequest(selection), context)).status, 503);
});
