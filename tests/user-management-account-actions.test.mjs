import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const actorId = "11111111-1111-4111-8111-111111111111";
const targetId = "22222222-2222-4222-8222-222222222222";

function compile(path, dependencies, context = {}) {
  const source = fs.readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require: (name) => {
      if (!Object.hasOwn(dependencies, name)) {
        throw new Error(`Unexpected dependency: ${name}`);
      }
      return dependencies[name];
    },
    ...context,
  });
  return exports;
}

function profile(id, role) {
  return {
    id,
    first_name: "Test",
    last_name: "Person",
    email: `${id}@example.invalid`,
    role,
    approval_status: "approved",
    is_active: true,
    is_blocked: false,
    must_change_password: false,
  };
}

function profileClient(target, calls = []) {
  return {
    calls,
    from(table) {
      assert.equal(table, "profiles");
      const filters = [];
      let update = null;
      return {
        select() { return this; },
        update(value) {
          update = value;
          return this;
        },
        eq(column, value) {
          filters.push({ kind: "eq", column, value });
          return this;
        },
        in(column, value) {
          filters.push({ kind: "in", column, value });
          return this;
        },
        neq(column, value) {
          filters.push({ kind: "neq", column, value });
          return this;
        },
        is(column, value) {
          filters.push({ kind: "is", column, value });
          return this;
        },
        async maybeSingle() {
          const matches = filters.every((filter) => {
            if (filter.kind === "eq") return target[filter.column] === filter.value;
            if (filter.kind === "in") return filter.value.includes(target[filter.column]);
            if (filter.kind === "neq") return target[filter.column] !== filter.value;
            return target[filter.column] === filter.value;
          });
          calls.push({ filters, update });
          if (update && matches) Object.assign(target, update);
          return {
            data: matches ? (update ? { id: target.id } : target) : null,
            error: null,
          };
        },
      };
    },
  };
}

function compileUserManagementAuth(target) {
  const permissions = compile("../lib/user-management/permissions.ts", {});
  return compile("../lib/auth/user-management.ts", {
    "server-only": {},
    "@/lib/auth/rights-authorization": {
      authorizeActor: async () => ({
        allowed: true,
        actor: { authUserId: target.id, erpUserId: 1, role: target.role, name: "Test" },
      }),
    },
    "@/lib/user-management/permissions": permissions,
  }, {
    process: {
      env: {
        NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-key",
        SUPABASE_SECRET_KEY: "test-secret",
      },
    },
    console: { error() {} },
  });
}

function setupPatch(
  actorRole,
  targetProfile,
  lastSuperadmin = false,
  { erpFailures = 0, authUpdateError = null } = {},
) {
  const calls = [];
  const erpCalls = [];
  const authCalls = [];
  const previousAuthEmail = targetProfile.email;
  let currentAuthEmail = previousAuthEmail;
  let remainingErpFailures = erpFailures;
  const supabase = profileClient(targetProfile, calls);
  supabase.auth = {
    admin: {
      async getUserById() {
        return { data: { user: { email: currentAuthEmail } }, error: null };
      },
      async updateUserById(_userId, attributes) {
        authCalls.push({ ...attributes });
        if (authUpdateError && attributes.email !== previousAuthEmail) {
          return { data: { user: null }, error: authUpdateError };
        }
        currentAuthEmail = attributes.email;
        return { data: { user: { email: currentAuthEmail } }, error: null };
      },
    },
  };
  let lastCheckCount = 0;
  const userManagementAuth = compileUserManagementAuth(targetProfile);
  const route = compile("../app/api/user-management/[userId]/route.ts", {
    "@/lib/supabase/admin": { getSupabaseAdminClient: () => supabase },
    "@/lib/auth/user-management": {
      canManageProfile: userManagementAuth.canManageProfile,
      getUserManagementActor: async () => ({ actor: { id: actorId, role: actorRole } }),
    },
    "@/lib/auth/superadmin": {
      isLastActiveSuperadmin: async () => {
        lastCheckCount += 1;
        return lastSuperadmin;
      },
      LAST_SUPERADMIN_MESSAGE: "Last Superadmin is protected.",
    },
    "@/lib/user-management/provision-erp-account": {
      ensureErpAccount: async (options) => {
        erpCalls.push({ ...options });
        if (remainingErpFailures > 0) {
          remainingErpFailures -= 1;
          throw new Error("ERP unavailable");
        }
      },
    },
    "@/lib/user-management/request": {
      isSameOriginRequest: () => true,
      readJsonRequestBody: (request) => request.json(),
    },
  }, { Response, console: { error() {} } });

  return {
    calls,
    erpCalls,
    authCalls,
    get currentAuthEmail() { return currentAuthEmail; },
    get lastCheckCount() { return lastCheckCount; },
    patch(body, userId = targetProfile.id) {
      const request = new Request(`http://localhost/api/user-management/${userId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return route.PATCH(request, { params: Promise.resolve({ userId }) });
    },
  };
}

function fullEdit(target, overrides = {}) {
  return {
    firstName: target.first_name,
    lastName: target.last_name,
    email: target.email,
    role: target.role,
    status: "active",
    ...overrides,
  };
}

test("Superadmin may manage other roles and their own account", () => {
  const auth = compileUserManagementAuth(profile(actorId, "superadmin"));
  const actor = { id: actorId, role: "superadmin" };
  for (const role of ["user", "admin", "superadmin"]) {
    assert.equal(auth.canManageProfile(actor, { id: targetId, role }), true);
  }
  assert.equal(auth.canManageProfile(actor, { id: actorId, role: "superadmin" }), true);

  const admin = { id: actorId, role: "admin" };
  assert.equal(auth.canManageProfile(admin, { id: targetId, role: "user" }), true);
  assert.equal(auth.canManageProfile(admin, { id: actorId, role: "admin" }), false);
  assert.equal(auth.canManageProfile(admin, { id: targetId, role: "admin" }), false);
  assert.equal(auth.canManageProfile(admin, { id: targetId, role: "superadmin" }), false);
});

test("Rights button permission ignores account status and is limited to manageable Users", () => {
  const permissions = compile("../lib/user-management/permissions.ts", {});
  for (const role of ["admin", "superadmin"]) {
    const actor = { id: actorId, role };
    for (const accountStatus of ["active", "blocked", "inactive", "rejected"]) {
      assert.equal(
        permissions.canShowRightsButton(actor, {
          id: targetId,
          role: "user",
          accountStatus,
          rightsEligible: accountStatus === "active",
        }),
        true,
        `${role} should retain Rights access visibility for ${accountStatus} Users`,
      );
    }
    assert.equal(
      permissions.canShowRightsButton(actor, { id: targetId, role: "admin" }),
      false,
    );
    assert.equal(
      permissions.canShowRightsButton(actor, { id: targetId, role: "superadmin" }),
      false,
    );
  }
});

test("Regular Users cannot obtain a User Management actor", async () => {
  const auth = compileUserManagementAuth(profile(actorId, "user"));
  const result = await auth.getUserManagementActor();
  assert.equal(result.actor, null);
  assert.equal(result.status, 403);
});

test("User Management propagates unauthenticated and denied account results", async () => {
  for (const status of [401, 403, 503]) {
    const auth = compile("../lib/auth/user-management.ts", {
      "server-only": {},
      "@/lib/user-management/permissions": compile("../lib/user-management/permissions.ts", {}),
      "@/lib/auth/rights-authorization": {
        authorizeActor: async () => ({ allowed: false, status, error: "Denied" }),
      },
    });
    const result = await auth.getUserManagementActor();
    assert.equal(result.actor, null);
    assert.equal(result.status, status);
  }
});

test("Superadmin can edit peer and self account profiles", async () => {
  const peer = setupPatch("superadmin", profile(targetId, "superadmin"));
  const peerResponse = await peer.patch({ firstName: "Updated", lastName: "Name" });
  assert.equal(peerResponse.status, 200);
  assert.deepEqual({ ...peer.calls.at(-1).update }, {
    first_name: "Updated",
    last_name: "Name",
  });
  assert.deepEqual(peer.erpCalls[0], {
    authUserId: targetId,
    profileRole: "superadmin",
    status: "Active",
    isBlocked: false,
    email: targetId + "@example.invalid",
    firstName: "Updated",
    lastName: "Name",
  });

  const self = setupPatch("superadmin", profile(actorId, "superadmin"));
  const selfResponse = await self.patch({ firstName: "Changed", lastName: "Name" });
  assert.equal(selfResponse.status, 200);
  assert.equal(self.calls.some((call) => call.update), true);
  assert.equal(self.lastCheckCount, 0);
});

test("Admin can manage Users only; the last Superadmin cannot be blocked", async () => {
  const fellowAdmin = setupPatch("admin", profile(targetId, "admin"));
  assert.equal((await fellowAdmin.patch({ firstName: "Changed", lastName: "Name" })).status, 403);
  assert.equal((await fellowAdmin.patch({ isBlocked: true })).status, 403);
  assert.equal(fellowAdmin.calls.some((call) => call.update), false);

  const blockedAdmin = profile(targetId, "admin");
  blockedAdmin.is_blocked = true;
  const unblockAdmin = setupPatch("admin", blockedAdmin);
  assert.equal((await unblockAdmin.patch({ isBlocked: false })).status, 403);
  assert.equal(unblockAdmin.calls.some((call) => call.update), false);

  const user = setupPatch("admin", profile(targetId, "user"));
  assert.equal((await user.patch({ firstName: "Updated", lastName: "Name" })).status, 200);

  const adminTarget = profile(targetId, "user");
  const adminRoleEdit = setupPatch("admin", adminTarget);
  const forbiddenRole = await adminRoleEdit.patch(
    fullEdit(adminTarget, { role: "admin" }),
  );
  assert.equal(forbiddenRole.status, 403);
  assert.equal(adminRoleEdit.calls.some((call) => call.update), false);

  const last = setupPatch("superadmin", profile(targetId, "superadmin"), true);
  assert.equal((await last.patch({ isBlocked: true })).status, 409);
  assert.equal(last.calls.some((call) => call.update), false);
});

test("Block and Unblock actions update profile and ERP state", async () => {
  const user = profile(targetId, "user");
  const block = setupPatch("admin", user);
  const blockResponse = await block.patch({ isBlocked: true });

  assert.equal(blockResponse.status, 200);
  assert.equal(user.is_blocked, true);
  assert.equal((await blockResponse.json()).status, "blocked");
  assert.equal(block.erpCalls[0].isBlocked, true);
  assert.equal(block.erpCalls[0].status, "Inactive");

  const unblock = setupPatch("admin", user);
  const unblockResponse = await unblock.patch({ isBlocked: false });

  assert.equal(unblockResponse.status, 200);
  assert.equal(user.is_blocked, false);
  assert.equal((await unblockResponse.json()).status, "active");
  assert.equal(unblock.erpCalls[0].isBlocked, false);
  assert.equal(unblock.erpCalls[0].status, "Active");
});

test("Superadmin can change their own role and synchronize the ERP role", async () => {
  const self = profile(actorId, "superadmin");
  const action = setupPatch("superadmin", self);
  const response = await action.patch(fullEdit(self, { role: "admin" }));

  assert.equal(response.status, 200);
  assert.equal(self.role, "admin");
  assert.equal(action.erpCalls[0].profileRole, "admin");
  assert.deepEqual(action.erpCalls[0], {
    authUserId: actorId,
    profileRole: "admin",
    status: "Active",
    isBlocked: false,
    email: self.email,
    firstName: self.first_name,
    lastName: self.last_name,
  });
});

test("Last active Superadmin cannot self-demote or disable themselves", async () => {
  for (const edit of [
    { role: "admin" },
    { status: "inactive" },
    { status: "rejected" },
  ]) {
    const self = profile(actorId, "superadmin");
    const action = setupPatch("superadmin", self, true);
    const response = await action.patch(fullEdit(self, edit));
    assert.equal(response.status, 409);
    assert.equal(self.role, "superadmin");
    assert.equal(self.is_active, true);
    assert.equal(action.calls.some((call) => call.update), false);
  }
});

test("Superadmin cannot block their own account even when another Superadmin exists", async () => {
  const self = profile(actorId, "superadmin");
  const action = setupPatch("superadmin", self, false);
  const response = await action.patch(fullEdit(self, { status: "blocked" }));

  assert.equal(response.status, 403);
  assert.equal(self.is_blocked, false);
  assert.equal(action.calls.some((call) => call.update), false);
});

test("Superadmin can edit Users, Admins, and other Superadmins", async () => {
  for (const role of ["user", "admin", "superadmin"]) {
    const target = profile(targetId, role);
    const action = setupPatch("superadmin", target);
    const response = await action.patch(fullEdit(target, { firstName: "Changed" }));
    assert.equal(response.status, 200);
    assert.equal(target.first_name, "Changed");
  }
});

test("Email edits validate and update Auth, profile, and ERP account", async () => {
  const target = profile(targetId, "user");
  const action = setupPatch("admin", target);
  const invalid = await action.patch(fullEdit(target, { email: "not-an-email" }));
  assert.equal(invalid.status, 400);
  assert.equal(action.authCalls.length, 0);
  assert.equal(action.calls.some((call) => call.update), false);

  const response = await action.patch(
    fullEdit(target, { email: " New.Address@Example.com " }),
  );
  assert.equal(response.status, 200);
  assert.equal(target.email, "new.address@example.com");
  assert.equal(action.currentAuthEmail, "new.address@example.com");
  assert.equal(action.authCalls[0].email, "new.address@example.com");
  assert.equal(action.erpCalls[0].email, "new.address@example.com");
});

test("Auth email update failure restores profile and ERP email", async () => {
  const target = profile(targetId, "user");
  const action = setupPatch("admin", target, false, {
    authUpdateError: { code: "email_exists", status: 422 },
  });
  const response = await action.patch(
    fullEdit(target, { email: "taken@example.com" }),
  );

  assert.equal(response.status, 409);
  assert.equal(target.email, `${targetId}@example.invalid`);
  assert.equal(action.currentAuthEmail, `${targetId}@example.invalid`);
  assert.deepEqual(action.erpCalls.map((call) => call.email), [
    "taken@example.com",
    `${targetId}@example.invalid`,
  ]);
});

test("Account statuses map to existing profile and ERP fields", async () => {
  const cases = [
    {
      status: "active",
      approval_status: "approved",
      is_active: true,
      is_blocked: false,
      erpStatus: "Active",
      responseStatus: "active",
    },
    {
      status: "inactive",
      approval_status: "approved",
      is_active: false,
      is_blocked: false,
      erpStatus: "Inactive",
      responseStatus: "inactive",
    },
    {
      status: "blocked",
      approval_status: "approved",
      is_active: true,
      is_blocked: true,
      erpStatus: "Inactive",
      responseStatus: "blocked",
    },
    {
      status: "rejected",
      approval_status: "rejected",
      is_active: true,
      is_blocked: false,
      erpStatus: "Inactive",
      responseStatus: "rejected",
    },
  ];

  for (const expected of cases) {
    const target = profile(targetId, "user");
    const action = setupPatch("admin", target);
    const response = await action.patch(fullEdit(target, { status: expected.status }));
    assert.equal(response.status, 200);
    assert.equal(target.approval_status, expected.approval_status);
    assert.equal(target.is_active, expected.is_active);
    assert.equal(target.is_blocked, expected.is_blocked);
    assert.equal(action.erpCalls[0].status, expected.erpStatus);
    assert.equal((await response.json()).status, expected.responseStatus);
  }
});

test("ERP failure restores the profile and can resynchronize the previous role", async () => {
  const target = profile(targetId, "user");
  const action = setupPatch("superadmin", target, false, { erpFailures: 1 });
  const response = await action.patch(fullEdit(target, { role: "admin" }));

  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /previous account data was restored/);
  assert.equal(target.role, "user");
  assert.deepEqual(action.erpCalls.map((call) => call.profileRole), ["admin", "user"]);
});

test("ERP rollback failure is reported with a Superadmin recovery path", async () => {
  const target = profile(targetId, "user");
  const action = setupPatch("superadmin", target, false, { erpFailures: 2 });
  const response = await action.patch(fullEdit(target, { role: "admin" }));

  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /rollback could not be verified/);
  assert.equal(target.role, "user");
  assert.deepEqual(action.erpCalls.map((call) => call.profileRole), ["admin", "user"]);
});

function setupSuperadminAction(
  targetProfile,
  lastSuperadmin = false,
  provisioningError = null,
) {
  const calls = [];
  const erpCalls = [];
  const supabase = profileClient(targetProfile, calls);
  let lastCheckCount = 0;
  const route = compile("../app/api/superadmin/users/[userId]/route.ts", {
    "@/lib/supabase/admin": { getSupabaseAdminClient: () => supabase },
    "@/lib/auth/superadmin": {
      getSuperadminActor: async () => ({
        actor: { id: actorId, role: "superadmin" },
      }),
      isLastActiveSuperadmin: async () => {
        lastCheckCount += 1;
        return lastSuperadmin;
      },
      LAST_SUPERADMIN_MESSAGE: "Last Superadmin is protected.",
    },
    "@/lib/user-management/provision-erp-account": {
      ensureErpAccount: async (options) => {
        erpCalls.push({ ...options });
        if (provisioningError) throw provisioningError;
      },
    },
    "@/lib/user-management/request": {
      isSameOriginRequest: () => true,
      readJsonRequestBody: (request) => request.json(),
    },
  }, { Response, console: { error() {} } });

  return {
    calls,
    erpCalls,
    get lastCheckCount() { return lastCheckCount; },
    post(userId = targetProfile.id, action = "demote") {
      const request = new Request(`http://localhost/api/superadmin/users/${userId}`, {
        method: "POST",
        headers: {
          origin: "http://localhost",
          "content-type": "application/json",
        },
        body: JSON.stringify({ action }),
      });
      return route.POST(request, { params: Promise.resolve({ userId }) });
    },
  };
}

test("Superadmin may demote another Superadmin or themself, but not the last one", async () => {
  const peer = setupSuperadminAction(profile(targetId, "superadmin"));
  const peerResponse = await peer.post();
  assert.equal(peerResponse.status, 200);
  assert.equal((await peerResponse.json()).message, "Superadmin demoted to Admin.");
  assert.deepEqual({ ...peer.calls.at(-1).update }, { role: "admin" });
  assert.deepEqual(peer.erpCalls, [{
    authUserId: targetId,
    profileRole: "admin",
    status: "Active",
    isBlocked: false,
    firstName: "Test",
    lastName: "Person",
  }]);

  const selfProfile = profile(actorId, "superadmin");
  const self = setupSuperadminAction(selfProfile);
  assert.equal((await self.post()).status, 200);
  assert.equal(selfProfile.role, "admin");
  assert.equal(self.lastCheckCount, 1);

  const last = setupSuperadminAction(profile(actorId, "superadmin"), true);
  assert.equal((await last.post()).status, 409);
  assert.equal(last.lastCheckCount, 1);
  assert.equal(last.calls.some((call) => call.update), false);
});

test("Approving a pending User provisions an ERP account only after approval", async () => {
  const pending = { ...profile(targetId, "user"), approval_status: "pending" };
  const action = setupSuperadminAction(pending);
  const response = await action.post(targetId, "approve");

  assert.equal(response.status, 200);
  assert.equal(pending.approval_status, "approved");
  assert.equal(pending.must_change_password, true);
  assert.deepEqual(action.erpCalls, [{
    authUserId: targetId,
    profileRole: "user",
    status: "Active",
    isBlocked: undefined,
    firstName: "Test",
    lastName: "Person",
  }]);
});

test("Approval does not report success when ERP provisioning fails", async () => {
  const pending = { ...profile(targetId, "user"), approval_status: "pending" };
  const action = setupSuperadminAction(pending, false, new Error("ERP unavailable"));
  const response = await action.post(targetId, "approve");

  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /ERP account provisioning failed/);
  assert.equal(pending.approval_status, "approved");
});

test("An approved User can retry ERP provisioning without changing approval", async () => {
  const approved = profile(targetId, "user");
  const action = setupSuperadminAction(approved);
  const response = await action.post(targetId, "approve");

  assert.equal(response.status, 200);
  assert.equal(action.erpCalls.length, 1);
  assert.equal(approved.approval_status, "approved");
});

test("Promoting an approved User synchronizes the ERP role", async () => {
  const user = profile(targetId, "user");
  const action = setupSuperadminAction(user);
  const response = await action.post(targetId, "promote");

  assert.equal(response.status, 200);
  assert.equal(user.role, "admin");
  assert.deepEqual(action.erpCalls, [{
    authUserId: targetId,
    profileRole: "admin",
    status: "Active",
    isBlocked: false,
    firstName: "Test",
    lastName: "Person",
  }]);
});

test("ERP role-sync status ignores must_change_password", async () => {
  const cases = [
    {
      is_active: true,
      is_blocked: false,
      must_change_password: true,
      expectedStatus: "Active",
    },
    {
      is_active: false,
      is_blocked: false,
      must_change_password: false,
      expectedStatus: "Inactive",
    },
    {
      is_active: true,
      is_blocked: true,
      must_change_password: false,
      expectedStatus: "Inactive",
    },
  ];

  for (const { expectedStatus, ...overrides } of cases) {
    const user = { ...profile(targetId, "user"), ...overrides };
    const action = setupSuperadminAction(user);
    const response = await action.post(targetId, "promote");

    assert.equal(response.status, 200);
    assert.equal(action.erpCalls[0].status, expectedStatus);
  }
});

test("A role-change ERP failure rolls the profile role back", async () => {
  const user = profile(targetId, "user");
  const action = setupSuperadminAction(user, false, new Error("ERP unavailable"));
  const response = await action.post(targetId, "promote");

  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /prior profile role was restored/);
  assert.equal(user.role, "user");
  assert.deepEqual(action.erpCalls.map((call) => call.profileRole), ["admin", "user"]);
});

function setupErpProvisioner() {
  const writes = [];
  const roleLookups = [];
  const authUser = {
    email: "  Alice@Example.COM ",
    user_metadata: {
      first_name: "Alice",
      full_name: "Alice Smith",
    },
  };
  const erpRoles = {
    User: { role_id: 1 },
    Admin: { role_id: 2 },
    Superadmin: { role_id: 3 },
  };
  const supabase = {
    auth: {
      admin: {
        getUserById: async () => ({ data: { user: authUser }, error: null }),
      },
    },
    from(table) {
      if (table === "role") {
        const filters = [];
        return {
          select() { return this; },
          eq(column, value) {
            filters.push({ column, value });
            return this;
          },
          async maybeSingle() {
            roleLookups.push(filters);
            return {
              data: erpRoles[filters.find((filter) => filter.column === "name")?.value] ?? null,
              error: null,
            };
          },
        };
      }
      assert.equal(table, "app_user");
      return {
        async upsert(account, options) {
          writes.push({ account: { ...account }, options: { ...options } });
          return { error: null };
        },
      };
    },
  };
  const provisioner = compile("../lib/user-management/provision-erp-account.ts", {
    "server-only": {},
    "@/lib/supabase/admin": { getSupabaseAdminClient: () => supabase },
  });
  return { ensureErpAccount: provisioner.ensureErpAccount, roleLookups, writes };
}

test("ERP provisioning maps profile roles and uses Auth metadata with an idempotent upsert", async () => {
  const provisioner = setupErpProvisioner();
  for (const [profileRole, roleId] of [
    ["user", 1],
    ["admin", 2],
    ["superadmin", 3],
  ]) {
    await provisioner.ensureErpAccount({
      authUserId: targetId,
      profileRole,
      status: "Active",
    });
    const write = provisioner.writes.at(-1);
    assert.deepEqual(write.account, {
      auth_user_id: targetId,
      first_name: "Alice",
      last_name: "Smith",
      email: "alice@example.com",
      role_id: roleId,
      status: "Active",
    });
    assert.deepEqual(write.options, { onConflict: "auth_user_id" });
  }
});
