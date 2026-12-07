import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const routes = [
  ["../app/api/user-management/route.ts", "GET"],
  ["../app/api/user-management/route.ts", "POST"],
  ["../app/api/user-management/[userId]/route.ts", "PATCH"],
  ["../app/api/user-management/[userId]/rights/route.ts", "GET"],
  ["../app/api/user-management/[userId]/rights/route.ts", "PUT"],
  ["../app/api/superadmin/pending/route.ts", "GET"],
  ["../app/api/superadmin/users/[userId]/route.ts", "POST"],
];

function compile(path, dependencies) {
  const source = fs.readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports, Response, URL, process, console,
    require: (name) => {
      if (!Object.hasOwn(dependencies, name)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    },
  });
  return exports;
}

function load(path, status, role, { supabase = null } = {}) {
  const denied = async () => ({ actor: null, status, error: "Denied" });
  const admin = {
    getSupabaseAdminClient: () => {
      if (supabase) return supabase;
      throw new Error("Denied request reached the database");
    },
  };
  const permissions = compile("../lib/user-management/permissions.ts", {});
  let userManagement = { getUserManagementActor: denied };
  let superadmin = { getSuperadminActor: denied };
  if (role) {
    userManagement = compile("../lib/auth/user-management.ts", {
      "server-only": {},
      "@/lib/user-management/permissions": permissions,
      "@/lib/auth/rights-authorization": {
        authorizeActor: async () => ({ allowed: true, actor: { authUserId: "test", role } }),
      },
    });
    superadmin = compile("../lib/auth/superadmin.ts", {
      "server-only": {},
      "@/lib/auth/user-management": userManagement,
      "@/lib/supabase/admin": admin,
    });
  }
  return compile(path, {
    "@/lib/supabase/admin": admin,
    "@/lib/auth/user-management": userManagement,
    "@/lib/auth/superadmin": superadmin,
    "@/lib/email/account-email-dispatcher": {
      dispatchAccountEmailOutbox: async () => ({
        claimed: 0,
        sent: 0,
        retryScheduled: 0,
        permanentlyFailed: 0,
        leaseLost: 0,
      }),
    },
    "@/lib/user-management/permissions": permissions,
    "@/lib/user-management/request": {
      isSameOriginRequest: () => true,
      readJsonRequestBody: (request) => request.json(),
    },
    "@/lib/user-management/rights": {},
    "@/lib/user-management/provision-erp-account": {},
  });
}

test("each protected API rejects unauthenticated and unauthorized requests before data access", async () => {
  for (const status of [401, 403]) {
    for (const [path, method] of routes) {
      const handler = load(path, status)[method];
      const request = new Request("http://localhost/api/test", { method });
      const result = await handler(request, { params: Promise.resolve({ userId: "test" }) });
      assert.equal(result.status, status, `${method} ${path}`);
    }
  }
});

test("API role guards reject regular Users", async () => {
  for (const role of ["user"]) {
    for (const [path, method] of routes) {
      const handler = load(path, 403, role)[method];
      const request = new Request("http://localhost/api/test", { method });
      const result = await handler(request, { params: Promise.resolve({ userId: "test" }) });
      assert.equal(result.status, 403, `${role}: ${method} ${path}`);
    }
  }
});

test("Admins may view Pending Approvals but cannot promote or demote accounts", async () => {
  const pendingSupabase = {
    from(table) {
      assert.equal(table, "profiles");
      const query = {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        limit() { return this; },
        then(resolve, reject) {
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const pending = await load(
    "../app/api/superadmin/pending/route.ts",
    200,
    "admin",
    { supabase: pendingSupabase },
  ).GET(new Request("http://localhost/api/superadmin/pending"));
  assert.equal(pending.status, 200);

  const userId = "22222222-2222-4222-8222-222222222222";
  for (const action of ["promote", "demote"]) {
    const handler = load("../app/api/superadmin/users/[userId]/route.ts", 403, "admin").POST;
    const request = new Request(`http://localhost/api/superadmin/users/${userId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const response = await handler(request, { params: Promise.resolve({ userId }) });
    assert.equal(response.status, 403);
  }
});
