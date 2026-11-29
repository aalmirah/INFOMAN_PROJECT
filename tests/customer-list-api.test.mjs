import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const fixtures = [
  { custno: "C0001", custname: "Globus Medical", address: "2560 Armistead Ave", payterm: "30D", stamp: "Added", is_deleted: false },
  { custno: "C0002", custname: "Acme Health", address: "7610 Miramar Rd, San Diego", payterm: "COD", stamp: "Added", is_deleted: false },
  { custno: "C0003", custname: "Globus Medical West", address: "1000 Fremont Ave", payterm: "45D", stamp: "Added", is_deleted: false },
  { custno: "C0004", custname: "Globus Deleted", address: "Old Address", payterm: "30D", stamp: "Deleted", is_deleted: true },
];

const rightAliases = {
  "customers.add": "CUSTOMER_ADD",
  "customers.edit": "CUSTOMER_EDIT",
  "customers.delete": "CUSTOMER_DELETE",
};

function setup({
  authorized = true,
  deniedStatus = 403,
  queryError = false,
  countError = false,
  grantedRights = [],
  role = "user",
  actorName = "Rich",
} = {}) {
  const rows = fixtures.map((customer) => ({ ...customer }));
  const calls = {
    module: null,
    right: null,
    table: null,
    columns: null,
    filters: [],
    search: null,
    ordered: null,
    operation: null,
    inserted: null,
    rpc: null,
  };
  const rights = role === "superadmin"
    ? Object.keys(rightAliases)
    : grantedRights;
  const actor = { role, name: actorName };
  const denial = {
    allowed: false,
    status: deniedStatus,
    error: deniedStatus === 401
      ? "Sign in to continue."
      : "You do not have permission for this module.",
  };
  const authorization = authorized
    ? {
      allowed: true,
      actor,
      rights: rights.map((code) => ({ code })),
    }
    : denial;

  function from(table) {
    calls.table = table;
    const state = {
      columns: null,
      head: false,
      filters: [],
      search: null,
      order: null,
      operation: "select",
      values: null,
    };

    function filteredRows() {
      let data = rows.filter((customer) =>
        state.filters.every(([column, value]) => customer[column] === value),
      );
      if (state.search) {
        const searchFilters = state.search.split(",").map((filter) => {
          const match = /^(custno|custname|address)\.ilike\.\*(.*)\*$/.exec(filter);
          assert.ok(match, `Unexpected search filter: ${filter}`);
          return { field: match[1], value: match[2].toLowerCase() };
        });
        data = data.filter((customer) =>
          searchFilters.some(({ field, value }) =>
            (customer[field] ?? "").toLowerCase().includes(value),
          ),
        );
      }
      if (state.order?.[1]?.ascending) {
        data.sort((first, second) => first[state.order[0]].localeCompare(second[state.order[0]]));
      }
      return data;
    }

    function execute() {
      if (queryError || (countError && state.head)) {
        return Promise.resolve({
          data: null,
          count: null,
          error: { code: "test-error" },
        });
      }

      if (state.operation === "insert") {
        calls.inserted = state.values;
        if (rows.some(({ custno }) => custno === state.values.custno)) {
          return Promise.resolve({ data: null, error: { code: "23505" } });
        }
        rows.push({ ...state.values, is_deleted: false, stamp: "Added" });
        return Promise.resolve({ data: { custno: state.values.custno }, error: null });
      }

      if (state.operation === "update") {
        const customer = filteredRows()[0];
        if (!customer) return Promise.resolve({ data: null, error: null });
        Object.assign(customer, state.values);
        if ("is_deleted" in state.values) {
          customer.stamp = state.values.is_deleted ? "Deleted" : "Restored";
        } else {
          customer.stamp = "Edited";
        }
        return Promise.resolve({ data: { custno: customer.custno }, error: null });
      }

      const data = filteredRows();
      if (state.head) {
        return Promise.resolve({ data: null, count: data.length, error: null });
      }
      const selectedColumns = state.columns.split(",").map((column) => column.trim());
      return Promise.resolve({
        data: data.map((customer) => Object.fromEntries(
          selectedColumns.map((column) => [column, customer[column]]),
        )),
        count: null,
        error: null,
      });
    }

    const query = {
      select(columns, options = {}) {
        state.columns = columns;
        state.head = options.head === true;
        if (!state.head && state.operation === "select") calls.columns = columns;
        return this;
      },
      eq(column, value) {
        state.filters.push([column, value]);
        calls.filters.push([column, value]);
        return this;
      },
      or(expression) {
        state.search = expression;
        calls.search = expression;
        return this;
      },
      order(column, options) {
        state.order = [column, options];
        calls.ordered = state.order;
        return this;
      },
      insert(values) {
        calls.operation = state.operation = "insert";
        state.values = values;
        return this;
      },
      update(values) {
        calls.operation = state.operation = "update";
        state.values = values;
        return this;
      },
      single() {
        return execute();
      },
      maybeSingle() {
        return execute();
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
    };
    return query;
  }

  const source = fs.readFileSync(
    fileURLToPath(new URL("../app/api/customers/route.ts", import.meta.url)),
    "utf8",
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require(name) {
      if (name === "@/lib/auth/rights-authorization") {
        return {
          authorizeModule: async (moduleCode) => {
            calls.module = moduleCode;
            return authorization;
          },
          authorizeRight: async (rightCode) => {
            calls.right = rightCode;
            if (!authorized) return denial;
            if (role === "superadmin" || rights.some((code) =>
              code === rightCode || code === rightAliases[rightCode],
            )) {
              return { allowed: true, actor };
            }
            return {
              allowed: false,
              status: 403,
              error: "You do not have permission for this action.",
            };
          },
          hasGrantedRight: (granted, rightCode) => granted.some((right) =>
            right.code === rightCode || right.code === rightAliases[rightCode],
          ),
        };
      }
      if (name === "@/lib/user-management/request") {
        return {
          isSameOriginRequest: () => true,
          readJsonRequestBody: (request) => request.json().catch(() => null),
        };
      }
      if (name === "@/lib/supabase/admin") {
        return {
          getSupabaseAdminClient: () => ({
            from,
            async rpc(functionName, args) {
              calls.rpc = { functionName, args };
              if (functionName !== "edit_customer_with_actor") {
                throw new Error(`Unexpected RPC: ${functionName}`);
              }
              const customer = rows.find((row) =>
                row.custno === args.p_custno && !row.is_deleted,
              );
              if (!customer) return { data: false, error: null };
              Object.assign(customer, {
                custname: args.p_custname,
                address: args.p_address,
                payterm: args.p_payterm,
              });
              customer.stamp = `EDIT ${args.p_actor_name} 2026-11-29 01:52 PM`;
              return { data: true, error: null };
            },
          }),
        };
      }
      throw new Error(`Unexpected dependency: ${name}`);
    },
    URL,
    Response,
    console: { error() {} },
  });
  return { ...exports, calls, rows };
}

async function get(getHandler, query = {}) {
  const params = new URLSearchParams(query);
  return getHandler(new Request(`http://localhost/api/customers?${params}`));
}

function mutationRequest(method, body) {
  return new Request("http://localhost/api/customers", {
    method,
    headers: {
      origin: "http://localhost",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

test("lists active customers for users from the singular table and excludes deleted rows", async () => {
  const app = setup();
  const response = await get(app.GET);

  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.customers.map((customer) => customer.custno), [
    "C0001", "C0002", "C0003",
  ]);
  assert.equal(app.calls.module, "CUSTOMER");
  assert.equal(app.calls.table, "customer");
  assert.equal(app.calls.columns, "custno, custname, address, payterm");
  assert.ok(app.calls.filters.some(([column, value]) => column === "is_deleted" && value === false));
  assert.equal(app.calls.ordered[0], "custno");
  assert.equal(app.calls.ordered[1].ascending, true);
  assert.equal("stamp" in data.customers[0], false);
  assert.equal("is_deleted" in data.customers[0], false);
  assert.equal(data.status, "active");
  assert.equal(data.statusCounts, null);
});

test("returns only the action permissions granted to the authorized user", async () => {
  const app = setup({ grantedRights: ["CUSTOMER_ADD", "customers.delete"] });
  const response = await get(app.GET);

  assert.deepEqual((await response.json()).permissions, {
    canAdd: true,
    canEdit: false,
    canDelete: true,
    showAdminColumns: false,
  });
});

test("returns live status tabs and exposes admin-only row metadata", async () => {
  const app = setup({ role: "admin" });
  const response = await get(app.GET);
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.status, "all");
  assert.deepEqual(data.statusCounts, { all: 4, active: 3, inactive: 1 });
  assert.equal(app.calls.columns, "custno, custname, address, payterm, is_deleted, stamp");
  assert.equal(data.customers.length, 4);
  assert.equal(data.customers[3].is_deleted, true);
  assert.equal(data.customers[3].stamp, "Deleted");
  assert.equal(data.permissions.showAdminColumns, true);
});

test("filters admin results by active and inactive status", async () => {
  const active = setup({ role: "admin" });
  const activeResponse = await get(active.GET, { status: "active" });
  const activeData = await activeResponse.json();
  assert.deepEqual(activeData.customers.map((customer) => customer.custno), [
    "C0001", "C0002", "C0003",
  ]);
  assert.deepEqual(activeData.statusCounts, { all: 4, active: 3, inactive: 1 });
  assert.ok(active.calls.filters.some(([column, value]) => column === "is_deleted" && value === false));

  const inactive = setup({ role: "superadmin" });
  const inactiveResponse = await get(inactive.GET, { status: "inactive" });
  assert.deepEqual(
    (await inactiveResponse.json()).customers.map((customer) => customer.custno),
    ["C0004"],
  );
  assert.ok(inactive.calls.filters.some(([column, value]) => column === "is_deleted" && value === true));
});

test("searches customer number, name, and address", async () => {
  for (const [search, expected] of [
    ["C0001", "C0001"],
    ["Acme", "C0002"],
    ["Miramar", "C0002"],
  ]) {
    const app = setup();
    const response = await get(app.GET, { search });
    assert.deepEqual(
      (await response.json()).customers.map((customer) => customer.custno),
      [expected],
      search,
    );
    assert.match(app.calls.search, /custno\.ilike\.\*/);
    assert.match(app.calls.search, /custname\.ilike\.\*/);
    assert.match(app.calls.search, /address\.ilike\.\*/);
  }
});

test("filters each payment term and combines it with search and status", async () => {
  for (const term of ["COD", "30D", "45D"]) {
    const app = setup();
    const response = await get(app.GET, { payterm: term });
    const customers = (await response.json()).customers;
    assert.ok(customers.length > 0);
    assert.ok(customers.every((customer) => customer.payterm === term));
  }

  const combined = setup({ role: "admin" });
  const response = await get(combined.GET, {
    search: "Globus",
    payterm: "30D",
    status: "active",
  });
  assert.deepEqual(
    (await response.json()).customers.map((customer) => customer.custno),
    ["C0001"],
  );
  assert.ok(combined.calls.search);
  assert.ok(combined.calls.filters.some(([column, value]) => column === "payterm" && value === "30D"));
  assert.ok(combined.calls.filters.some(([column, value]) => column === "is_deleted" && value === false));
});

test("denies users access to all or inactive customers", async () => {
  for (const status of ["all", "inactive"]) {
    const app = setup();
    const response = await get(app.GET, { status });
    assert.equal(response.status, 403);
    assert.equal(app.calls.table, null);
  }
});

test("denies unauthorized list requests before querying the customer table", async () => {
  for (const [status, error] of [
    [401, "Sign in to continue."],
    [403, "You do not have permission for this module."],
  ]) {
    const app = setup({ authorized: false, deniedStatus: status });
    const response = await get(app.GET);

    assert.equal(response.status, status);
    assert.equal(app.calls.module, "CUSTOMER");
    assert.equal(app.calls.table, null);
    assert.equal((await response.json()).error, error);
  }
});

test("adds customers only with the add right and validates payment terms", async () => {
  const denied = setup();
  const deniedResponse = await denied.POST(mutationRequest("POST", {
    custno: "C0005",
    custname: "New Customer",
    address: "Main Street",
    payterm: "COD",
  }));
  assert.equal(deniedResponse.status, 403);
  assert.equal(denied.calls.table, null);

  const allowed = setup({ grantedRights: ["CUSTOMER_ADD"] });
  const response = await allowed.POST(mutationRequest("POST", {
    custno: "C0005",
    custname: "New Customer",
    address: "Main Street",
    payterm: " COD ",
  }));
  assert.equal(response.status, 201);
  assert.equal(allowed.rows.length, 5);
  assert.equal(allowed.calls.inserted.custno, "C0005");
  assert.equal(allowed.calls.inserted.payterm, "COD");

  for (const payterm of ["60D", "Net 30", "Prepaid", ""]) {
    const invalid = setup({ grantedRights: ["CUSTOMER_ADD"] });
    const invalidResponse = await invalid.POST(mutationRequest("POST", {
      custno: "C0005",
      custname: "New Customer",
      address: "Main Street",
      payterm,
    }));
    assert.equal(invalidResponse.status, 400);
    assert.equal(invalid.calls.table, null);
  }
});

test("soft-deletes and restores customers through the authorized delete right", async () => {
  const app = setup({ role: "admin", grantedRights: ["CUSTOMER_DELETE"] });
  const deleted = await app.PATCH(mutationRequest("PATCH", {
    action: "delete",
    custno: "C0001",
  }));
  assert.equal(deleted.status, 200);
  assert.equal(app.rows.find((customer) => customer.custno === "C0001").is_deleted, true);
  assert.equal(app.calls.operation, "update");

  const restored = await app.PATCH(mutationRequest("PATCH", {
    action: "restore",
    custno: "C0001",
  }));
  assert.equal(restored.status, 200);
  assert.equal(app.rows.find((customer) => customer.custno === "C0001").is_deleted, false);

  const hardDelete = setup({ role: "admin", grantedRights: ["CUSTOMER_DELETE"] });
  const rejected = await hardDelete.PATCH(mutationRequest("PATCH", {
    action: "hard-delete",
    custno: "C0001",
  }));
  assert.equal(rejected.status, 400);
});

test("edits active customer details with the authorized server actor in the audit stamp", async () => {
  const denied = setup({ role: "admin" });
  const deniedResponse = await denied.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname: "Updated Name",
    address: "Updated Address",
    payterm: "45D",
  }));
  assert.equal(deniedResponse.status, 403);
  assert.equal(denied.calls.operation, null);

  const allowed = setup({ role: "admin", grantedRights: ["CUSTOMER_EDIT"] });
  const response = await allowed.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname: "Updated Name",
    address: "Updated Address",
    payterm: " 45D ",
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(allowed.calls.rpc)), {
    functionName: "edit_customer_with_actor",
    args: {
      p_custno: "C0001",
      p_custname: "Updated Name",
      p_address: "Updated Address",
      p_payterm: "45D",
      p_actor_name: "Rich",
    },
  });
  assert.deepEqual(
    allowed.rows.find((customer) => customer.custno === "C0001"),
    {
      custno: "C0001",
      custname: "Updated Name",
      address: "Updated Address",
      payterm: "45D",
      stamp: "EDIT Rich 2026-11-29 01:52 PM",
      is_deleted: false,
    },
  );

  const spoofed = setup({ role: "admin", grantedRights: ["CUSTOMER_EDIT"] });
  const spoofedResponse = await spoofed.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname: "Updated Name",
    address: "Updated Address",
    payterm: "45D",
    actor_name: "Forged Client Name",
  }));
  assert.equal(spoofedResponse.status, 400);
  assert.equal(spoofed.calls.rpc, null);

  const unsupportedTerm = setup({ role: "admin", grantedRights: ["CUSTOMER_EDIT"] });
  const unsupportedTermResponse = await unsupportedTerm.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname: "Updated Name",
    address: "Updated Address",
    payterm: "Prepaid",
  }));
  assert.equal(unsupportedTermResponse.status, 400);
  assert.equal(unsupportedTerm.calls.rpc, null);
});

test("does not return misleading zero counts when status-count queries fail", async () => {
  const app = setup({ role: "admin", countError: true });
  const response = await get(app.GET);
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /status counts/);
});

test("denies customer restoration to regular users even if a delete right is granted", async () => {
  const app = setup({ grantedRights: ["CUSTOMER_DELETE"] });
  const response = await app.PATCH(mutationRequest("PATCH", {
    action: "restore",
    custno: "C0004",
  }));
  assert.equal(response.status, 403);
  assert.equal(app.calls.operation, null);
});

test("rejects unsupported payment term filters and reports query failures", async () => {
  const invalid = setup();
  for (const payterm of ["60D", "Net 30", "Prepaid"]) {
    const response = await get(invalid.GET, { payterm });
    assert.equal(response.status, 400);
    assert.equal(invalid.calls.table, null);
  }

  const failed = setup({ queryError: true });
  const response = await get(failed.GET);
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /Could not load customers/);
});
