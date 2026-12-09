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

const activeDetail = {
  transno: "TR000003",
  salesdate: "2026-10-03",
  custname: "Northwind Clinic",
  employeename: "Maria Santos",
  sale_is_deleted: false,
  prodcode: "PC0001",
  product_description: "Desktop",
  quantity: "2.00",
  unitprice: "12.50",
  line_total: "25.0000",
  sale_total: "25.0000",
  has_missing_active_price: false,
  is_deleted: false,
  stamp: "ADD Verified Seller 2026-10-03",
};
const inactiveDetail = {
  ...activeDetail,
  prodcode: "PC0002",
  product_description: "Monitor",
  quantity: "1.00",
  unitprice: "8.00",
  line_total: "8.0000",
  is_deleted: true,
  stamp: "DELETE Verified Seller 2026-10-03",
};
const sentinelDetail = {
  ...activeDetail,
  prodcode: null,
  product_description: null,
  quantity: null,
  unitprice: null,
  line_total: null,
  is_deleted: null,
  stamp: null,
  sale_total: "0",
};
const productOptions = [
  { prodcode: "PC0001", description: "Desktop", unit: "ea", unitprice: "12.50" },
  { prodcode: "PC0003", description: "No eligible price", unit: "pc", unitprice: null },
];
const detailRights = [
  "sales.access",
  "sales.sale_detail_view",
  "sales.sale_detail_add",
  "sales.sale_detail_edit",
  "sales.sale_detail_delete",
];

function setup({
  role = "admin",
  grantedRights = detailRights,
  moduleAllowed = true,
  rpcRows = [activeDetail, inactiveDetail],
  rpcError = null,
  mutateResult = true,
  mutateError = null,
  options = productOptions,
  actorName = "Verified Seller",
} = {}) {
  const calls = { modules: [], rights: [], rpcs: [] };
  const actor = {
    role,
    name: actorName,
    authUserId: "11111111-1111-4111-8111-111111111111",
  };
  const rights = grantedRights.map((code) => ({ code }));
  const denied = {
    allowed: false,
    status: 403,
    error: "You do not have permission for this action.",
  };

  async function rpc(name, args) {
    calls.rpcs.push({ name, args });
    if (name === "salesdetail_list_with_totals") {
      if (rpcError) return { data: null, error: rpcError };
      if (role === "user" && !args.p_include_inactive_sale &&
        rpcRows.some((row) => row.sale_is_deleted)) {
        return { data: [], error: null };
      }
      const selected = rpcRows.filter((row) =>
        args.p_status === "all" ||
        (args.p_status === "active" && row.is_deleted === false) ||
        (args.p_status === "inactive" && row.is_deleted === true) ||
        row.prodcode === null,
      );
      return { data: selected, error: null };
    }
    if (name === "salesdetail_product_options") {
      return { data: options, error: null };
    }
    if (name === "mutate_salesdetail_with_actor") {
      return { data: mutateResult, error: mutateError };
    }
    throw new Error(`Unexpected RPC: ${name}`);
  }

  const dependencies = {
    "@/lib/auth/rights-authorization": {
      authorizeModule: async (code) => {
        calls.modules.push(code);
        return moduleAllowed
          ? { allowed: true, actor, rights }
          : denied;
      },
      authorizeRight: async (code) => {
        calls.rights.push(code);
        return grantedRights.includes(code) ||
          grantedRights.includes(code.toUpperCase().replaceAll(".", "_"))
          ? { allowed: true, actor }
          : denied;
      },
      hasGrantedRight: (granted, code) => granted.some((right) =>
        right.code === code ||
        right.code === code.toUpperCase().replaceAll(".", "_"),
      ),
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
      getSupabaseAdminClient: () => ({ rpc }),
    },
  };
  const route = loadRoute(
    "../app/api/sales/[transno]/details/route.ts",
    dependencies,
  );
  const context = { params: Promise.resolve({ transno: "TR000003" }) };
  return { calls, route, context };
}

function request(path, { method = "GET", body, origin = "http://localhost" } = {}) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: {
      origin,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("Sales Detail view requires module and detail-view rights", async () => {
  const deniedModule = setup({ moduleAllowed: false });
  assert.equal(
    (await deniedModule.route.GET(
      request("/api/sales/TR000003/details"),
      deniedModule.context,
    )).status,
    403,
  );

  const noViewRight = setup({ grantedRights: ["sales.access"] });
  assert.equal(
    (await noViewRight.route.GET(
      request("/api/sales/TR000003/details"),
      noViewRight.context,
    )).status,
    403,
  );
  assert.deepEqual(noViewRight.calls.rpcs, []);
});

test("User receives active detail lines only and no Status or Stamp", async () => {
  const user = setup({ role: "user" });
  const response = await user.route.GET(
    request("/api/sales/TR000003/details?status=active"),
    user.context,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.details.length, 1);
  assert.equal(payload.details[0].prodCode, "PC0001");
  assert.equal(Object.hasOwn(payload.details[0], "is_deleted"), false);
  assert.equal(Object.hasOwn(payload.details[0], "stamp"), false);
  assert.equal(payload.permissions.showAdminColumns, false);
  assert.equal(payload.statusCounts, null);
  assert.deepEqual(JSON.parse(JSON.stringify(user.calls.rpcs[0])), {
    name: "salesdetail_list_with_totals",
    args: {
      p_transno: "TR000003",
      p_status: "active",
      p_include_inactive_sale: false,
    },
  });
});

test("User cannot request inactive rows or retrieve an inactive sale", async () => {
  const user = setup({ role: "user" });
  assert.equal(
    (await user.route.GET(
      request("/api/sales/TR000003/details?status=inactive"),
      user.context,
    )).status,
    403,
  );

  const inactiveSale = setup({
    role: "user",
    rpcRows: [{ ...activeDetail, sale_is_deleted: true }],
  });
  assert.equal(
    (await inactiveSale.route.GET(
      request("/api/sales/TR000003/details"),
      inactiveSale.context,
    )).status,
    404,
  );
});

test("Admin Active, Inactive, and All filters include status counts and audit stamps", async () => {
  for (const [status, codes] of [
    ["active", ["PC0001"]],
    ["inactive", ["PC0002"]],
    ["all", ["PC0001", "PC0002"]],
  ]) {
    const admin = setup();
    const response = await admin.route.GET(
      request(`/api/sales/TR000003/details?status=${status}`),
      admin.context,
    );
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload.details.map((detail) => detail.prodCode), codes);
    assert.equal(payload.statusCounts.all, 2);
    assert.equal(payload.statusCounts.active, 1);
    assert.equal(payload.statusCounts.inactive, 1);
    assert.equal(typeof payload.details[0].is_deleted, "boolean");
    assert.equal(typeof payload.details[0].stamp, "string");
    assert.equal(admin.calls.rpcs[0].args.p_status, "all");
  }
});

test("Admin product options use sale-date prices and preserve unavailable prices", async () => {
  const admin = setup();
  const response = await admin.route.GET(
    request("/api/sales/TR000003/details"),
    admin.context,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.products, [
    { prodCode: "PC0001", description: "Desktop", unit: "ea", unitPrice: "12.50" },
    { prodCode: "PC0003", description: "No eligible price", unit: "pc", unitPrice: null },
  ]);
  assert.equal(payload.total, "25.0000");
  assert.equal(payload.totalUnavailable, false);
  assert.equal(admin.calls.rpcs[1].name, "salesdetail_product_options");
});

test("Empty Sales Details return an active total of zero", async () => {
  const admin = setup({ rpcRows: [sentinelDetail], options: [] });
  const response = await admin.route.GET(
    request("/api/sales/TR000003/details"),
    admin.context,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.details, []);
  assert.equal(payload.total, "0");
  assert.equal(payload.totalUnavailable, false);
});

test("Missing historical price is surfaced as unavailable for line and sale totals", async () => {
  const row = {
    ...activeDetail,
    unitprice: null,
    line_total: null,
    sale_total: null,
    has_missing_active_price: true,
  };
  const admin = setup({ rpcRows: [row] });
  const response = await admin.route.GET(
    request("/api/sales/TR000003/details"),
    admin.context,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.details[0].unitPrice, null);
  assert.equal(payload.details[0].lineTotal, null);
  assert.equal(payload.total, null);
  assert.equal(payload.totalUnavailable, true);
});

test("Add, Edit, Delete, and Restore require their existing rights", async () => {
  const scenarios = [
    ["POST", { prodCode: "PC0001", quantity: "2" }, "sales.sale_detail_add"],
    ["PATCH", { action: "edit", prodCode: "PC0001", quantity: "2" }, "sales.sale_detail_edit"],
    ["PATCH", { action: "delete", prodCode: "PC0001" }, "sales.sale_detail_delete"],
  ];
  for (const [method, body, right] of scenarios) {
    const denied = setup({ grantedRights: ["sales.access"] });
    const response = await denied.route[method](
      request("/api/sales/TR000003/details", { method, body }),
      denied.context,
    );
    assert.equal(response.status, 403);
    assert.deepEqual(denied.calls.rights, [right]);
    assert.deepEqual(denied.calls.rpcs, []);
  }
});

test("User with delete right cannot restore a detail line", async () => {
  const user = setup({ role: "user" });
  const response = await user.route.PATCH(
    request("/api/sales/TR000003/details", {
      method: "PATCH",
      body: { action: "restore", prodCode: "PC0001" },
    }),
    user.context,
  );
  assert.equal(response.status, 403);
  assert.deepEqual(user.calls.modules, ["SALES"]);
  assert.deepEqual(user.calls.rights, []);
  assert.deepEqual(user.calls.rpcs, []);
});

test("Admin and Superadmin can restore without a separate or delete detail right", async () => {
  for (const role of ["admin", "superadmin"]) {
    const admin = setup({ role, grantedRights: ["sales.access"] });
    const response = await admin.route.PATCH(
      request("/api/sales/TR000003/details", {
        method: "PATCH",
        body: { action: "restore", prodCode: "PC0002" },
      }),
      admin.context,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(admin.calls.modules, ["SALES"]);
    assert.deepEqual(admin.calls.rights, []);
  }
});

test("Add sends only validated quantity and a server-derived actor to the RPC", async () => {
  const admin = setup();
  const response = await admin.route.POST(
    request("/api/sales/TR000003/details", {
      method: "POST",
      body: { prodCode: "PC0003", quantity: "1.25" },
    }),
    admin.context,
  );
  assert.equal(response.status, 201);
  assert.deepEqual(admin.calls.rights, ["sales.sale_detail_add"]);
  assert.deepEqual(JSON.parse(JSON.stringify(admin.calls.rpcs[0])), {
    name: "mutate_salesdetail_with_actor",
    args: {
      p_action: "add",
      p_transno: "TR000003",
      p_prodcode: "PC0003",
      p_quantity: "1.25",
      p_auth_user_id: "11111111-1111-4111-8111-111111111111",
      p_actor_name: "Verified Seller",
    },
  });
});

test("Edit, soft delete, and Admin/Superadmin restore use the existing composite key", async () => {
  const mutations = [
    { action: "edit", body: { action: "edit", prodCode: "PC0001", quantity: "3.25" } },
    { action: "delete", body: { action: "delete", prodCode: "PC0001" } },
    { action: "restore", body: { action: "restore", prodCode: "PC0002" } },
  ];
  for (const role of ["admin", "superadmin"]) {
    for (const mutation of mutations) {
      const admin = setup({ role });
      const response = await admin.route.PATCH(
        request("/api/sales/TR000003/details", {
          method: "PATCH",
          body: mutation.body,
        }),
        admin.context,
      );
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(JSON.stringify(admin.calls.rpcs[0].args)), {
        p_action: mutation.action,
        p_transno: "TR000003",
        p_prodcode: mutation.action === "restore" ? "PC0002" : "PC0001",
        p_quantity: mutation.action === "edit" ? "3.25" : null,
        p_auth_user_id: "11111111-1111-4111-8111-111111111111",
        p_actor_name: "Verified Seller",
      });
    }
  }
});

test("Add and Edit reject invalid quantities and unexpected fields", async () => {
  const invalid = [
    { prodCode: "PC0001", quantity: "-1" },
    { prodCode: "PC0001", quantity: "1.001" },
    { prodCode: "PC0001", quantity: "100000000" },
    { prodCode: "PC0001", quantity: "1e2" },
    { prodCode: "PC0001", quantity: "1", unitPrice: 100 },
    { prodCode: "PC0001", quantity: "1", actor: "forged" },
  ];
  for (const body of invalid) {
    const admin = setup();
    const response = await admin.route.POST(
      request("/api/sales/TR000003/details", { method: "POST", body }),
      admin.context,
    );
    assert.equal(response.status, 400);
    assert.deepEqual(admin.calls.rpcs, []);
  }

  const invalidEdit = setup();
  assert.equal(
    (await invalidEdit.route.PATCH(
      request("/api/sales/TR000003/details", {
        method: "PATCH",
        body: { action: "edit", prodCode: "PC0001", quantity: "2", total: 25 },
      }),
      invalidEdit.context,
    )).status,
    400,
  );
  assert.deepEqual(invalidEdit.calls.rpcs, []);
});

test("Mutations validate same-origin requests and transaction/product identifiers", async () => {
  const wrongOrigin = setup();
  assert.equal(
    (await wrongOrigin.route.POST(
      request("/api/sales/TR000003/details", {
        method: "POST",
        origin: "https://attacker.invalid",
        body: { prodCode: "PC0001", quantity: "1" },
      }),
      wrongOrigin.context,
    )).status,
    403,
  );
  assert.equal(wrongOrigin.calls.rights.length, 0);

  const invalidProduct = setup();
  assert.equal(
    (await invalidProduct.route.POST(
      request("/api/sales/TR000003/details", {
        method: "POST",
        body: { prodCode: "TOOLONG", quantity: "1" },
      }),
      invalidProduct.context,
    )).status,
    400,
  );

  const invalidTransaction = setup();
  assert.equal(
    (await invalidTransaction.route.POST(
      request("/api/sales/TR000003/details", {
        method: "POST",
        body: { prodCode: "PC0001", quantity: "1" },
      }),
      { params: Promise.resolve({ transno: "invalid" }) },
    )).status,
    400,
  );
});

test("Mutation maps duplicate, missing, inactive, and failed-state errors safely", async () => {
  for (const [code, expectedStatus] of [
    ["23505", 409],
    ["23503", 404],
    ["23514", 409],
    ["22023", 400],
  ]) {
    const admin = setup({ mutateError: { code } });
    const response = await admin.route.POST(
      request("/api/sales/TR000003/details", {
        method: "POST",
        body: { prodCode: "PC0001", quantity: "1" },
      }),
      admin.context,
    );
    assert.equal(response.status, expectedStatus);
  }
  const notFound = setup({ mutateResult: false });
  assert.equal(
    (await notFound.route.PATCH(
      request("/api/sales/TR000003/details", {
        method: "PATCH",
        body: { action: "restore", prodCode: "PC0001" },
      }),
      notFound.context,
    )).status,
    404,
  );
});

test("SQL uses sale-date historical prices, soft deletion, actor stamps, and service-role RPC grants", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL(
      "../supabase/migration/dev19_salesdetail_actor_mutations.sql",
      import.meta.url,
    )),
    "utf8",
  );
  assert.match(migration, /history\.effdate <= sale\.salesdate/);
  assert.match(migration, /history\.is_deleted = false/);
  assert.match(migration, /ORDER BY history\.effdate DESC\s+LIMIT 1/);
  assert.match(migration, /line\.quantity \* historical_price\.unitprice/);
  assert.match(migration, /line\.is_deleted = false/);
  assert.match(migration, /NOT EXISTS\s*\(\s*SELECT 1\s*FROM public\.salesdetail AS existing_detail/s);
  assert.match(migration, /SET is_deleted = true/);
  assert.match(migration, /SET is_deleted = false/);
  assert.match(migration, /SET quantity = p_quantity/);
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /set_config\('app\.username', v_actor_name, true\)/);
  assert.match(migration, /SECURITY INVOKER/);
  assert.match(migration, /SET search_path = pg_catalog, public, pg_temp/);
  assert.match(migration, /TO service_role/);
  assert.doesNotMatch(migration, /DELETE FROM public\.salesdetail/i);
});
