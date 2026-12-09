import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

function loadRoute(sourcePath, dependencies) {
  const source = fs.readFileSync(
    fileURLToPath(new URL(sourcePath, import.meta.url)),
    "utf8",
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require(name) {
      if (!Object.hasOwn(dependencies, name)) {
        throw new Error(`Unexpected import: ${name}`);
      }
      return dependencies[name];
    },
    Response,
    URL,
    console: { error() {} },
  });
  return exports;
}

const activeHeader = {
  transno: "TR000003",
  salesdate: "2026-10-03",
  custno: "C0001",
  empno: "00001",
  is_deleted: false,
};

function setup({
  rights = ["sales.sale_edit", "sales.sale_delete"],
  role = "admin",
  header = activeHeader,
  rpcData = true,
  rpcError = null,
} = {}) {
  const calls = { rights: [], rpc: [], selects: [] };
  const actor = {
    role,
    name: "Verified Seller",
    authUserId: "11111111-1111-4111-8111-111111111111",
  };
  const supabase = {
    from(table) {
      assert.equal(table, "sales");
      const filters = [];
      const query = {
        select(columns) {
          calls.selects.push(columns);
          return this;
        },
        eq(column, value) {
          filters.push([column, value]);
          return this;
        },
        async maybeSingle() {
          return {
            data: filters.every(([column, value]) => header?.[column] === value)
              ? header
              : null,
            error: null,
          };
        },
      };
      return query;
    },
    async rpc(name, args) {
      calls.rpc.push({ name, args });
      return { data: rpcData, error: rpcError };
    },
  };
  const dependencies = {
    "@/lib/auth/rights-authorization": {
      authorizeRight: async (right) => {
        calls.rights.push(right);
        return rights.includes(right)
          ? { allowed: true, actor }
          : {
            allowed: false,
            status: 403,
            error: "You do not have permission for this action.",
          };
      },
    },
    "@/lib/user-management/request": {
      isSameOriginRequest: (request) =>
        request.headers.get("origin") === new URL(request.url).origin,
      readJsonRequestBody: async (request) => {
        try {
          return await request.json();
        } catch {
          return null;
        }
      },
    },
    "@/lib/supabase/admin": {
      getSupabaseAdminClient: () => supabase,
    },
  };
  return {
    calls,
    route: loadRoute("../app/api/sales/[transno]/route.ts", dependencies),
    context: { params: Promise.resolve({ transno: "TR000003" }) },
  };
}

function request({ method = "GET", body, origin = "http://localhost" } = {}) {
  return new Request("http://localhost/api/sales/TR000003", {
    method,
    headers: {
      origin,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("Sales Header GET requires edit permission and returns editable source fields", async () => {
  const denied = setup({ rights: [] });
  assert.equal((await denied.route.GET(request(), denied.context)).status, 403);
  assert.deepEqual(denied.calls.selects, []);

  const allowed = setup();
  const response = await allowed.route.GET(request(), allowed.context);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), {
    transNo: "TR000003",
    salesDate: "2026-10-03",
    custNo: "C0001",
    empNo: "00001",
  });
});

test("Sales Header edit validates fields, preserves the route transaction number, and forwards the actor", async () => {
  const invalidBodies = [
    { action: "edit", salesDate: "2026-02-30", custNo: "C0001", empNo: "00001" },
    { action: "edit", salesDate: "2026-10-04", custNo: "", empNo: "00001" },
    { action: "edit", salesDate: "2026-10-04", custNo: "C0001", empNo: "123456" },
    { action: "edit", salesDate: "2026-10-04", custNo: "C0001", empNo: "00001", transNo: "TR000099" },
    { action: "edit", salesDate: "2026-10-04", custNo: "C0001", empNo: "00001", total: 99 },
  ];
  for (const body of invalidBodies) {
    const invalid = setup();
    assert.equal(
      (await invalid.route.PATCH(
        request({ method: "PATCH", body }),
        invalid.context,
      )).status,
      400,
    );
    assert.deepEqual(invalid.calls.rpc, []);
  }

  const edit = setup();
  const response = await edit.route.PATCH(
    request({
      method: "PATCH",
      body: {
        action: "edit",
        salesDate: "2026-10-04",
        custNo: "C0002",
        empNo: "00002",
      },
    }),
    edit.context,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(edit.calls.rpc[0])), {
    name: "mutate_sales_header_with_actor",
    args: {
      p_action: "edit",
      p_transno: "TR000003",
      p_salesdate: "2026-10-04",
      p_custno: "C0002",
      p_empno: "00002",
      p_auth_user_id: "11111111-1111-4111-8111-111111111111",
      p_actor_name: "Verified Seller",
    },
  });
});

test("Sales Header delete requires delete permission and sends only a soft-delete action", async () => {
  const denied = setup({ rights: ["sales.sale_edit"] });
  assert.equal(
    (await denied.route.PATCH(
      request({ method: "PATCH", body: { action: "delete" } }),
      denied.context,
    )).status,
    403,
  );
  assert.deepEqual(denied.calls.rpc, []);

  const allowed = setup();
  const response = await allowed.route.PATCH(
    request({ method: "PATCH", body: { action: "delete" } }),
    allowed.context,
  );
  assert.equal(response.status, 200);
  assert.equal(allowed.calls.rpc[0].args.p_action, "delete");
  assert.equal(allowed.calls.rpc[0].args.p_transno, "TR000003");
  assert.equal(allowed.calls.rpc[0].args.p_salesdate, null);
  assert.equal(allowed.calls.rpc[0].args.p_actor_name, "Verified Seller");
});

test("Sales Header restore is Admin/Superadmin-only and sends only a restore action", async () => {
  const denied = setup({ role: "user" });
  const deniedResponse = await denied.route.PATCH(
    request({ method: "PATCH", body: { action: "restore" } }),
    denied.context,
  );
  assert.equal(deniedResponse.status, 403);
  assert.deepEqual(denied.calls.rpc, []);

  const invalid = setup({ role: "superadmin" });
  assert.equal(
    (await invalid.route.PATCH(
      request({ method: "PATCH", body: { action: "restore", transNo: "TR000099" } }),
      invalid.context,
    )).status,
    400,
  );
  assert.deepEqual(invalid.calls.rpc, []);

  const allowed = setup({ role: "superadmin" });
  const response = await allowed.route.PATCH(
    request({ method: "PATCH", body: { action: "restore" } }),
    allowed.context,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(allowed.calls.rpc[0])), {
    name: "mutate_sales_header_with_actor",
    args: {
      p_action: "restore",
      p_transno: "TR000003",
      p_salesdate: null,
      p_custno: null,
      p_empno: null,
      p_auth_user_id: "11111111-1111-4111-8111-111111111111",
      p_actor_name: "Verified Seller",
    },
  });
});

test("Inactive customer or employee choices are rejected by the mutation service", async () => {
  const invalidRelationship = setup({
    rpcError: { code: "23503", message: "Customer is not active" },
  });
  const response = await invalidRelationship.route.PATCH(
    request({
      method: "PATCH",
      body: {
        action: "edit",
        salesDate: "2026-10-04",
        custNo: "C0002",
        empNo: "00002",
      },
    }),
    invalidRelationship.context,
  );
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /active customer and employee/);
});

test("Sales Header deletion reports database child-record protection clearly", async () => {
  const blocked = setup({
    rpcError: {
      code: "P0001",
      message: "Cannot delete sales row: 1 active related record(s) still exist.",
    },
  });
  const response = await blocked.route.PATCH(
    request({ method: "PATCH", body: { action: "delete" } }),
    blocked.context,
  );
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /active Sales Details or Payments/);
});

test("Sales Header mutations require same-origin requests and active parent records", async () => {
  const wrongOrigin = setup();
  assert.equal(
    (await wrongOrigin.route.PATCH(
      request({
        method: "PATCH",
        origin: "https://attacker.invalid",
        body: { action: "delete" },
      }),
      wrongOrigin.context,
    )).status,
    403,
  );
  assert.deepEqual(wrongOrigin.calls.rights, []);

  const missing = setup({ rpcData: false });
  assert.equal(
    (await missing.route.PATCH(
      request({ method: "PATCH", body: { action: "edit", salesDate: "2026-10-04", custNo: "C0001", empNo: "00001" } }),
      missing.context,
    )).status,
    404,
  );
});

test("DEV20 SQL updates only Sales Header fields and preserves child-delete protections", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL(
      "../supabase/migration/dev20_sales_header_edit_delete.sql",
      import.meta.url,
    )),
    "utf8",
  );
  assert.match(migration, /SET salesdate = p_salesdate,\s+custno = v_custno,\s+empno = v_empno/);
  assert.match(migration, /SET is_deleted = true/);
  assert.match(migration, /SET is_deleted = false/);
  assert.match(migration, /v_action NOT IN \('edit', 'delete', 'restore'\)/);
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /set_config\('app\.username', v_actor_name, true\)/);
  assert.match(migration, /SECURITY INVOKER/);
  assert.match(migration, /SET search_path = pg_catalog, public, pg_temp/);
  assert.match(migration, /sales_bu_check/);
  assert.match(migration, /'salesdetail', 'transno'/);
  assert.match(migration, /'payment', 'transno'/);
  assert.match(migration, /GRANT SELECT \(transno, is_deleted\)\s+ON TABLE public\.payment/);
  assert.match(migration, /FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /TO service_role/);
  assert.doesNotMatch(migration, /DELETE FROM public\.sales\b/i);
  assert.doesNotMatch(migration, /UPDATE public\.salesdetail|UPDATE public\.payment/i);

  const salesHeaderMigration = fs.readFileSync(
    fileURLToPath(new URL(
      "../supabase/migration/dev17_sales_header_actor_mutations.sql",
      import.meta.url,
    )),
    "utf8",
  );
  assert.match(migration, /SET salesdate = p_salesdate/);
  assert.match(
    salesHeaderMigration,
    /history\.effdate <= sale\.salesdate\s+AND history\.is_deleted = false\s+ORDER BY history\.effdate DESC\s+LIMIT 1/,
  );
});
