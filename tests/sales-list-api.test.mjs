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

const salesRows = [
  {
    transno: "TR000003",
    salesdate: "2026-10-03",
    custname: "Northwind Clinic",
    employeename: "Maria Santos",
    total: "234.50",
    is_deleted: false,
    stamp: "ADD Verified Seller 2026:10-03 10:00 AM",
  },
  {
    transno: "TR000002",
    salesdate: "2026-10-02",
    custname: "Bayside Health",
    employeename: "Daniel Reyes",
    total: "0",
    is_deleted: false,
    stamp: "ADD Verified Seller 2026:10-02 10:00 AM",
  },
  {
    transno: "TR000001",
    salesdate: "2026-10-01",
    custname: "Inactive Customer",
    employeename: "Inactive Employee",
    total: "50",
    is_deleted: true,
    stamp: "ADD Verified Seller 2026:10-01 10:00 AM",
  },
];

function setup({
  role = "user",
  moduleAllowed = true,
  canAdd = true,
  canEdit = role !== "user",
  canDelete = role !== "user",
  canViewDetails = false,
  queryError = false,
  rpcRows = salesRows,
} = {}) {
  const calls = { module: [], rights: [], rpc: [], selects: [], filters: [], orders: [] };
  const actor = {
    role,
    name: "Verified Seller",
    authUserId: "11111111-1111-4111-8111-111111111111",
  };
  const rights = [
    ...(canAdd ? [{ code: "sales.sale_add" }] : []),
    ...(canEdit ? [{ code: "sales.sale_edit" }] : []),
    ...(canDelete ? [{ code: "sales.sale_delete" }] : []),
    ...(canViewDetails ? [{ code: "sales.sale_detail_view" }] : []),
  ];
  const authorizationFailure = {
    allowed: false,
    status: 403,
    error: "You do not have permission for this module.",
  };

  function from(table) {
    const state = { filters: [], head: false };
    const rows = table === "customer"
      ? [
        { custno: "C0001", custname: "Northwind Clinic", is_deleted: false },
        { custno: "C0002", custname: "Deleted Customer", is_deleted: true },
      ]
      : table === "employee"
        ? [
          { empno: "00001", firstname: "Maria", lastname: "Santos", is_deleted: false },
          { empno: "00002", firstname: "Deleted", lastname: "Employee", is_deleted: true },
        ]
        : salesRows;

    const query = {
      select(columns, options = {}) {
        calls.selects.push([table, columns]);
        state.head = options.head === true;
        return this;
      },
      eq(column, value) {
        calls.filters.push([table, column, value]);
        state.filters.push([column, value]);
        return this;
      },
      order(column, options) {
        calls.orders.push([table, column, options]);
        return this;
      },
      then(resolve, reject) {
        if (queryError) {
          return Promise.resolve({ data: null, count: null, error: { code: "test-error" } })
            .then(resolve, reject);
        }
        const selected = rows.filter((row) =>
          state.filters.every(([column, value]) => row[column] === value),
        );
        const result = state.head
          ? { data: null, count: selected.length, error: null }
          : { data: selected, error: null };
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return query;
  }

  async function rpc(name, args) {
    calls.rpc.push({ name, args });
    if (name === "sales_list_with_totals") {
      if (queryError) return { data: null, error: { code: "test-error" } };
      const selected = rpcRows.filter((sale) =>
        (args.p_status === "all" ||
          (args.p_status === "active" && !sale.is_deleted) ||
          (args.p_status === "inactive" && sale.is_deleted)) &&
        (!args.p_search ||
          [sale.transno, sale.custname, sale.employeename]
            .some((value) => value.toLowerCase().includes(args.p_search.toLowerCase()))),
      );
      return { data: selected, error: null };
    }
    if (name === "reserve_sale_transno") {
      return { data: "TR000099", error: null };
    }
    if (name === "release_sale_transno") {
      return { data: true, error: null };
    }
    if (name === "mutate_sale_with_actor") {
      return { data: true, error: null };
    }
    throw new Error(`Unexpected RPC: ${name}`);
  }

  const dependencies = {
    "@/lib/auth/rights-authorization": {
      authorizeModule: async (code) => {
        calls.module.push(code);
        return moduleAllowed
          ? { allowed: true, actor, rights }
          : authorizationFailure;
      },
      authorizeRight: async (code) => {
        calls.rights.push(code);
        const allowed = code === "sales.sale_add"
          ? canAdd
          : code === "sales.sale_edit"
            ? canEdit
            : code === "sales.sale_delete"
              ? canDelete
              : false;
        return allowed
          ? { allowed: true, actor }
          : authorizationFailure;
      },
      hasGrantedRight: (granted, code) => granted.some((right) => right.code === code),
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
      getSupabaseAdminClient: () => ({ from, rpc }),
    },
  };

  return {
    calls,
    route: loadRoute("../app/api/sales/route.ts", dependencies),
    optionsRoute: loadRoute("../app/api/sales/options/route.ts", dependencies),
  };
}

function mutationRequest(body, origin = "http://localhost") {
  return new Request("http://localhost/api/sales", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("Sales GET returns required fields, historical totals, and admin status filters", async () => {
  const { route, calls } = setup({ role: "admin" });
  const response = await route.GET(new Request(
    "http://localhost/api/sales?search=Northwind&status=active",
  ));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const payload = await response.json();
  assert.equal(payload.status, "active");
  assert.deepEqual(payload.statusCounts, { all: 3, active: 2, inactive: 1 });
  assert.deepEqual(payload.sales, [{
    transNo: "TR000003",
    salesDate: "2026-10-03",
    customerName: "Northwind Clinic",
    employeeName: "Maria Santos",
    total: 234.5,
    totalUnavailable: false,
    is_deleted: false,
    stamp: "ADD Verified Seller 2026:10-03 10:00 AM",
  }]);
  assert.deepEqual(calls.module, ["SALES"]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.rpc[0])), {
    name: "sales_list_with_totals",
    args: { p_search: "Northwind", p_status: "active" },
  });
});

test("Sales list search supports transaction number, customer, and employee; user sees active rows only", async () => {
  const { route, calls } = setup();
  const transaction = await route.GET(new Request(
    "http://localhost/api/sales?search=TR000003",
  ));
  const customer = await route.GET(new Request(
    "http://localhost/api/sales?search=Bayside",
  ));
  const employee = await route.GET(new Request(
    "http://localhost/api/sales?search=Daniel",
  ));
  for (const response of [transaction, customer, employee]) {
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.status, "active");
    assert.equal(payload.statusCounts, null);
    assert.ok(payload.sales.every((sale) => !("is_deleted" in sale) && !("stamp" in sale)));
  }
  assert.deepEqual(calls.rpc.map(({ args }) => args.p_search), [
    "TR000003",
    "Bayside",
    "Daniel",
  ]);
  assert.deepEqual(calls.rpc.map(({ args }) => args.p_status), [
    "active",
    "active",
    "active",
  ]);
});

test("Sales list only advertises Sales Details when the view right is granted", async () => {
  const denied = setup({ role: "user", canViewDetails: false });
  const deniedPayload = await (await denied.route.GET(new Request(
    "http://localhost/api/sales",
  ))).json();
  assert.equal(deniedPayload.permissions.canViewDetails, false);

  const allowed = setup({ role: "user", canViewDetails: true });
  const allowedPayload = await (await allowed.route.GET(new Request(
    "http://localhost/api/sales",
  ))).json();
  assert.equal(allowedPayload.permissions.canViewDetails, true);
});

test("Sales list advertises header actions only for granted edit and delete rights", async () => {
  const permitted = setup({
    role: "user",
    canAdd: false,
    canEdit: true,
    canDelete: false,
  });
  const payload = await (await permitted.route.GET(new Request(
    "http://localhost/api/sales",
  ))).json();
  assert.equal(payload.permissions.canEdit, true);
  assert.equal(payload.permissions.canDelete, false);
});

test("Sales API marks missing-data totals unavailable and preserves zero for empty sales", async () => {
  const { route } = setup({
    role: "admin",
    rpcRows: [
      { ...salesRows[1], total: "0" },
      { ...salesRows[0], total: null },
    ],
  });
  const response = await route.GET(new Request("http://localhost/api/sales"));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.sales.map(({ total, totalUnavailable }) => ({
    total,
    totalUnavailable,
  })), [
    { total: 0, totalUnavailable: false },
    { total: null, totalUnavailable: true },
  ]);
});

test("Sales access and action rights are enforced and user cannot request inactive sales", async () => {
  const deniedModule = setup({ moduleAllowed: false });
  assert.equal(
    (await deniedModule.route.GET(new Request("http://localhost/api/sales"))).status,
    403,
  );
  const restrictedStatus = setup();
  assert.equal(
    (await restrictedStatus.route.GET(
      new Request("http://localhost/api/sales?status=inactive"),
    )).status,
    403,
  );
  const noSaleRight = setup({ canAdd: false });
  assert.equal(
    (await noSaleRight.route.POST(mutationRequest({
      transNo: "TR000099",
      salesDate: "2026-10-10",
      custNo: "C0001",
      empNo: "00001",
    }))).status,
    403,
  );
  assert.deepEqual(noSaleRight.calls.rights, ["sales.sale_add"]);
});

test("Sale creation validates required values, origin, and verified actor identity", async () => {
  const valid = {
    transNo: "TR000099",
    salesDate: "2026-10-10",
    custNo: "C0001",
    empNo: "00001",
  };
  const invalidCases = [
    { ...valid, salesDate: "" },
    { ...valid, salesDate: "2026-02-30" },
    { ...valid, transNo: "TR1" },
    { ...valid, custNo: " " },
    { ...valid, empNo: "000001" },
    { ...valid, stamp: "forged" },
    { ...valid, status: "Active" },
  ];
  for (const body of invalidCases) {
    const { route, calls } = setup();
    assert.equal((await route.POST(mutationRequest(body))).status, 400);
    assert.equal(calls.rpc.length, 0);
  }

  const wrongOrigin = setup();
  assert.equal(
    (await wrongOrigin.route.POST(mutationRequest(valid, "https://attacker.invalid"))).status,
    403,
  );
  assert.equal(wrongOrigin.calls.rights.length, 0);

  const created = setup();
  const response = await created.route.POST(mutationRequest(valid));
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { success: true, transNo: "TR000099" });
  assert.deepEqual(created.calls.rights, ["sales.sale_add"]);
  assert.deepEqual(JSON.parse(JSON.stringify(created.calls.rpc[0])), {
    name: "mutate_sale_with_actor",
    args: {
      p_transno: "TR000099",
      p_salesdate: "2026-10-10",
      p_custno: "C0001",
      p_empno: "00001",
      p_auth_user_id: "11111111-1111-4111-8111-111111111111",
      p_actor_name: "Verified Seller",
    },
  });
});

test("Sales options are Sales-authorized and return only active customer and employee fields", async () => {
  const { optionsRoute, calls } = setup();
  const response = await optionsRoute.GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const payload = await response.json();
  assert.deepEqual(payload, {
    customers: [{ custNo: "C0001", customerName: "Northwind Clinic" }],
    employees: [{ empNo: "00001", employeeName: "Maria Santos" }],
  });
  assert.equal(calls.rpc.length, 0);
  assert.ok(calls.filters.some(([table, column, value]) =>
    table === "customer" && column === "is_deleted" && value === false,
  ));
  assert.ok(calls.filters.some(([table, column, value]) =>
    table === "employee" && column === "is_deleted" && value === false,
  ));
  assert.deepEqual(calls.selects.filter(([table]) =>
    table === "customer" || table === "employee",
  ), [
    ["customer", "custno,custname"],
    ["employee", "empno,firstname,lastname"],
  ]);
  assert.deepEqual(calls.module, ["SALES"]);
  assert.deepEqual(calls.rights, []);

  const denied = setup({ canAdd: false });
  assert.equal((await denied.optionsRoute.GET()).status, 403);
  assert.deepEqual(denied.calls.module, ["SALES"]);
  assert.deepEqual(denied.calls.rights, []);
});

test("Sales reservation is same-origin, Sales-authorized, and bound to the verified user", async () => {
  const { optionsRoute, calls } = setup();
  const response = await optionsRoute.POST(new Request(
    "http://localhost/api/sales/options",
    { method: "POST", headers: { origin: "http://localhost" } },
  ));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { transNo: "TR000099" });
  assert.deepEqual(calls.rights, ["sales.sale_add"]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.rpc[0])), {
    name: "reserve_sale_transno",
    args: { p_auth_user_id: "11111111-1111-4111-8111-111111111111" },
  });

  const wrongOrigin = setup();
  assert.equal(
    (await wrongOrigin.optionsRoute.POST(new Request(
      "http://localhost/api/sales/options",
      { method: "POST", headers: { origin: "https://attacker.invalid" } },
    ))).status,
    403,
  );
  assert.equal(wrongOrigin.calls.rights.length, 0);

  const denied = setup({ canAdd: false });
  assert.equal(
    (await denied.optionsRoute.POST(new Request(
      "http://localhost/api/sales/options",
      { method: "POST", headers: { origin: "http://localhost" } },
    ))).status,
    403,
  );
  assert.equal(denied.calls.rpc.length, 0);
});

test("Sales reservation cancellation is same-origin, authorized, and bound to the verified user", async () => {
  const { optionsRoute, calls } = setup();
  const response = await optionsRoute.DELETE(new Request(
    "http://localhost/api/sales/options",
    {
      method: "DELETE",
      headers: { origin: "http://localhost", "content-type": "application/json" },
      body: JSON.stringify({ transNo: "TR000099" }),
    },
  ));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { success: true, released: true });
  assert.deepEqual(calls.rights, ["sales.sale_add"]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.rpc[0])), {
    name: "release_sale_transno",
    args: {
      p_transno: "TR000099",
      p_auth_user_id: "11111111-1111-4111-8111-111111111111",
    },
  });

  const wrongOrigin = setup();
  const deniedOrigin = await wrongOrigin.optionsRoute.DELETE(new Request(
    "http://localhost/api/sales/options",
    {
      method: "DELETE",
      headers: { origin: "https://attacker.invalid", "content-type": "application/json" },
      body: JSON.stringify({ transNo: "TR000099" }),
    },
  ));
  assert.equal(deniedOrigin.status, 403);
  assert.equal(wrongOrigin.calls.rpc.length, 0);

  const invalid = setup();
  const invalidResponse = await invalid.optionsRoute.DELETE(new Request(
    "http://localhost/api/sales/options",
    {
      method: "DELETE",
      headers: { origin: "http://localhost", "content-type": "application/json" },
      body: JSON.stringify({ transNo: "TR000099", authUserId: "forged" }),
    },
  ));
  assert.equal(invalidResponse.status, 400);
  assert.equal(invalid.calls.rpc.length, 0);
});

test("Sales API rejects query failures and invalid status filters safely", async () => {
  const failure = setup({ queryError: true });
  const failedResponse = await failure.route.GET(new Request("http://localhost/api/sales"));
  assert.equal(failedResponse.status, 502);
  assert.equal(failedResponse.headers.get("Cache-Control"), "no-store");

  const invalid = setup({ role: "admin" });
  assert.equal(
    (await invalid.route.GET(
      new Request("http://localhost/api/sales?status=deleted"),
    )).status,
    400,
  );
});
