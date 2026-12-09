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
  "customers.view": "CUSTOMER_ACCESS",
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
  actorName = "Rich Admin",
  rpcError = null,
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
    rpc: [],
    errors: [],
    auditRows: [],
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

  function rpc(name, args) {
    calls.rpc.push({ name, args });
    if (rpcError) return Promise.resolve({ data: null, error: rpcError });

    const action = args.p_action;
    const actionNames = {
      add: "ADD",
      edit: "EDIT",
      delete: "DELETE",
      restore: "RESTORE",
    };

    if (action === "add") {
      calls.inserted = {
        custno: args.p_custno,
        custname: args.p_custname,
        address: args.p_address,
        payterm: args.p_payterm,
      };
      if (rows.some(({ custno }) => custno === args.p_custno)) {
        return Promise.resolve({ data: null, error: { code: "23505" } });
      }
      rows.push({
        custno: args.p_custno,
        custname: args.p_custname,
        address: args.p_address,
        payterm: args.p_payterm,
        is_deleted: false,
        stamp: `${actionNames[action]} ${args.p_actor_name} 2026-11-29 01:00 PM`,
      });
    } else {
      const customer = rows.find(({ custno, is_deleted }) =>
        custno === args.p_custno &&
        is_deleted === (action === "restore"),
      );
      if (!customer) return Promise.resolve({ data: false, error: null });
      if (action === "edit") {
        Object.assign(customer, {
          custname: args.p_custname,
          address: args.p_address,
          payterm: args.p_payterm,
        });
      } else {
        customer.is_deleted = action === "delete";
      }
      customer.stamp = `${actionNames[action]} ${args.p_actor_name} 2026-11-29 01:00 PM`;
    }

    calls.auditRows.push({
      action: actionNames[action],
      action_by: args.p_actor_name,
    });
    return Promise.resolve({ data: true, error: null });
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
        return { getSupabaseAdminClient: () => ({ from, rpc }) };
      }
      throw new Error(`Unexpected dependency: ${name}`);
    },
    URL,
    Response,
    console: { error: (...args) => calls.errors.push(args) },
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

test("customers.view grants list and search access only, never CRUD", async () => {
  const app = setup({ grantedRights: ["customers.view"] });
  const response = await get(app.GET, { search: "Globus" });
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(data.customers.map((customer) => customer.custno), ["C0001", "C0003"]);
  assert.deepEqual(data.permissions, {
    canAdd: false,
    canEdit: false,
    canDelete: false,
    showAdminColumns: false,
  });

  const add = await app.POST(mutationRequest("POST", {
    custno: "C0005",
    custname: "New Customer",
    address: "New Street",
    payterm: "COD",
  }));
  const edit = await app.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname: "Updated Customer",
    address: "Updated Street",
    payterm: "COD",
  }));
  const deleteCustomer = await app.PATCH(mutationRequest("PATCH", {
    action: "delete",
    custno: "C0001",
  }));
  assert.deepEqual([add.status, edit.status, deleteCustomer.status], [403, 403, 403]);
  assert.equal(app.calls.rpc.length, 0);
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
  assert.equal(allowed.calls.rpc[0].name, "mutate_customer_with_actor");
  assert.equal(allowed.calls.rpc[0].args.p_actor_name, "Rich Admin");

  const duplicate = setup({ grantedRights: ["CUSTOMER_ADD"] });
  const duplicateResponse = await duplicate.POST(mutationRequest("POST", {
    custno: "C0001",
    custname: "Duplicate Customer",
    address: "Main Street",
    payterm: "COD",
  }));
  assert.equal(duplicateResponse.status, 409);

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

test("adds and edits customer names longer than 20 characters", async () => {
  const custname = "North American Advanced Biomedical Solutions";
  const addApp = setup({
    role: "admin",
    grantedRights: ["CUSTOMER_ADD"],
  });
  const addResponse = await addApp.POST(mutationRequest("POST", {
    custno: "C0005",
    custname,
    address: "Main Street",
    payterm: "COD",
  }));
  assert.equal(addResponse.status, 201);
  assert.equal(addApp.calls.rpc[0].args.p_custname, custname);
  assert.equal(addApp.rows.find((customer) => customer.custno === "C0005").custname, custname);

  const editApp = setup({
    role: "admin",
    grantedRights: ["CUSTOMER_EDIT"],
  });
  const editResponse = await editApp.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname,
    address: "Updated Street",
    payterm: "30D",
  }));
  assert.equal(editResponse.status, 200);
  assert.equal(editApp.calls.rpc[0].args.p_custname, custname);
  assert.equal(editApp.rows.find((customer) => customer.custno === "C0001").custname, custname);
  assert.match(editApp.rows.find((customer) => customer.custno === "C0001").stamp, /^EDIT Rich Admin /);
});

test("keeps database mutation diagnostics in server logs without exposing them to users", async () => {
  const app = setup({
    role: "admin",
    grantedRights: ["CUSTOMER_EDIT"],
    rpcError: {
      code: "22001",
      message: "value too long for type character varying(20)",
      details: "Database-specific detail",
      hint: "Apply the customer name migration.",
    },
  });
  const response = await app.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname: "North American Advanced Biomedical Solutions",
    address: "Updated Street",
    payterm: "30D",
  }));
  const payload = await response.json();

  assert.equal(response.status, 502);
  assert.equal(payload.error, "Could not edit customer. Please try again.");
  assert.doesNotMatch(JSON.stringify(payload), /character varying|Database-specific detail|migration/);
  assert.equal(app.calls.errors[0][0], "Customer edit failed.");
  assert.deepEqual(
    JSON.parse(JSON.stringify(app.calls.errors[0][1])),
    {
      code: "22001",
      message: "value too long for type character varying(20)",
      details: "Database-specific detail",
      hint: "Apply the customer name migration.",
    },
  );
});

test("requires a nonblank customer name for Add and Edit", async () => {
  const app = setup({
    role: "admin",
    grantedRights: ["CUSTOMER_ADD", "CUSTOMER_EDIT"],
  });
  const addResponse = await app.POST(mutationRequest("POST", {
    custno: "C0005",
    custname: "   ",
    address: "Main Street",
    payterm: "COD",
  }));
  const editResponse = await app.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname: "",
    address: "Updated Street",
    payterm: "30D",
  }));
  assert.equal(addResponse.status, 400);
  assert.equal(editResponse.status, 400);
  assert.equal(app.calls.rpc.length, 0);
});

test("records the authenticated server actor for Add, Edit, Delete, and Restore", async () => {
  const app = setup({
    role: "admin",
    grantedRights: ["CUSTOMER_ADD", "CUSTOMER_EDIT", "CUSTOMER_DELETE"],
    actorName: "Rich Admin",
  });
  const added = await app.POST(mutationRequest("POST", {
    custno: "C0005",
    custname: "New Customer",
    address: "Main Street",
    payterm: "COD",
  }));
  const edited = await app.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname: "Updated Customer",
    address: "Updated Street",
    payterm: "45D",
  }));
  const deleted = await app.PATCH(mutationRequest("PATCH", {
    action: "delete",
    custno: "C0002",
  }));
  const restored = await app.PATCH(mutationRequest("PATCH", {
    action: "restore",
    custno: "C0004",
  }));

  assert.deepEqual(
    [added.status, edited.status, deleted.status, restored.status],
    [201, 200, 200, 200],
  );
  assert.deepEqual(
    app.calls.rpc.map(({ name, args }) => [name, args.p_action, args.p_actor_name]),
    [
      ["mutate_customer_with_actor", "add", "Rich Admin"],
      ["mutate_customer_with_actor", "edit", "Rich Admin"],
      ["mutate_customer_with_actor", "delete", "Rich Admin"],
      ["mutate_customer_with_actor", "restore", "Rich Admin"],
    ],
  );
  assert.deepEqual(
    app.calls.auditRows,
    ["ADD", "EDIT", "DELETE", "RESTORE"].map((action) => ({
      action,
      action_by: "Rich Admin",
    })),
  );
  for (const [custno, action] of [
    ["C0005", "ADD"],
    ["C0001", "EDIT"],
    ["C0002", "DELETE"],
    ["C0004", "RESTORE"],
  ]) {
    assert.match(
      app.rows.find((customer) => customer.custno === custno).stamp,
      new RegExp(`^${action} Rich Admin `),
    );
  }
});

test("rejects client-supplied actor identity for every customer mutation", async () => {
  const app = setup({
    role: "admin",
    grantedRights: ["CUSTOMER_ADD", "CUSTOMER_EDIT", "CUSTOMER_DELETE"],
  });
  const post = await app.POST(mutationRequest("POST", {
    custno: "C0005",
    custname: "New Customer",
    address: "Main Street",
    payterm: "COD",
    p_actor_name: "Mallory",
  }));
  const edit = await app.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname: "Spoofed Name",
    address: "Spoofed Address",
    payterm: "45D",
    p_actor_name: "Mallory",
  }));
  const deleteResponse = await app.PATCH(mutationRequest("PATCH", {
    action: "delete",
    custno: "C0001",
    p_actor_name: "Mallory",
  }));
  const restore = await app.PATCH(mutationRequest("PATCH", {
    action: "restore",
    custno: "C0004",
    p_actor_name: "Mallory",
  }));

  assert.deepEqual(
    [post.status, edit.status, deleteResponse.status, restore.status],
    [400, 400, 400, 400],
  );
  assert.equal(app.calls.rpc.length, 0);
});

test("does not mutate when the server actor identity is missing", async () => {
  for (const actorName of [" ", "authenticator"]) {
    const app = setup({
      role: "admin",
      grantedRights: ["CUSTOMER_ADD", "CUSTOMER_EDIT"],
      actorName,
    });
    const added = await app.POST(mutationRequest("POST", {
      custno: "C0005",
      custname: "New Customer",
      address: "Main Street",
      payterm: "COD",
    }));
    const edited = await app.PATCH(mutationRequest("PATCH", {
      action: "edit",
      custno: "C0001",
      custname: "Updated Customer",
      address: "Updated Street",
      payterm: "45D",
    }));

    assert.equal(added.status, 503);
    assert.equal(edited.status, 503);
    assert.equal(app.calls.rpc.length, 0);
  }
});

test("denies soft deletion without the customers.delete right", async () => {
  const app = setup({ role: "admin" });
  const response = await app.PATCH(mutationRequest("PATCH", {
    action: "delete",
    custno: "C0001",
  }));
  assert.equal(response.status, 403);
  assert.equal(app.calls.rpc.length, 0);
  assert.equal(app.rows.find((customer) => customer.custno === "C0001").is_deleted, false);
});

test("authorized delete and Admin/Superadmin restore update customer status", async () => {
  for (const role of ["admin", "superadmin"]) {
    const app = setup({ role, grantedRights: ["CUSTOMER_DELETE"] });
    const deleted = await app.PATCH(mutationRequest("PATCH", {
      action: "delete",
      custno: "C0001",
    }));
    assert.equal(deleted.status, 200, role);
    assert.equal(app.rows.find((customer) => customer.custno === "C0001").is_deleted, true);
    assert.equal(
      app.calls.rpc[app.calls.rpc.length - 1].args.p_actor_name,
      "Rich Admin",
    );

    const inactive = await get(app.GET, { status: "inactive" });
    assert.ok((await inactive.json()).customers.some((customer) => customer.custno === "C0001"));
    const active = await get(app.GET, { status: "active" });
    assert.ok(!(await active.json()).customers.some((customer) => customer.custno === "C0001"));

    const restored = await app.PATCH(mutationRequest("PATCH", {
      action: "restore",
      custno: "C0001",
    }));
    assert.equal(restored.status, 200, role);
    assert.equal(app.rows.find((customer) => customer.custno === "C0001").is_deleted, false);

    const activeAfterRestore = await get(app.GET, { status: "active" });
    assert.ok((await activeAfterRestore.json()).customers.some((customer) => customer.custno === "C0001"));
    const inactiveAfterRestore = await get(app.GET, { status: "inactive" });
    assert.ok(!(await inactiveAfterRestore.json()).customers.some((customer) => customer.custno === "C0001"));
  }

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
  assert.equal(denied.calls.rpc.length, 0);

  const allowed = setup({ role: "admin", grantedRights: ["CUSTOMER_EDIT"] });
  const response = await allowed.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname: "Updated Name",
    address: "Updated Address",
    payterm: " 45D ",
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(allowed.calls.rpc)), [{
    name: "mutate_customer_with_actor",
    args: {
      p_action: "edit",
      p_custno: "C0001",
      p_actor_name: "Rich Admin",
      p_custname: "Updated Name",
      p_address: "Updated Address",
      p_payterm: "45D",
    },
  }]);
  assert.deepEqual(
    allowed.rows.find((customer) => customer.custno === "C0001"),
    {
      custno: "C0001",
      custname: "Updated Name",
      address: "Updated Address",
      payterm: "45D",
      stamp: "EDIT Rich Admin 2026-11-29 01:00 PM",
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
  assert.equal(spoofed.calls.rpc.length, 0);

  const unsupportedTerm = setup({ role: "admin", grantedRights: ["CUSTOMER_EDIT"] });
  const unsupportedTermResponse = await unsupportedTerm.PATCH(mutationRequest("PATCH", {
    action: "edit",
    custno: "C0001",
    custname: "Updated Name",
    address: "Updated Address",
    payterm: "Prepaid",
  }));
  assert.equal(unsupportedTermResponse.status, 400);
  assert.equal(unsupportedTerm.calls.rpc.length, 0);

  const updated = allowed.rows.find((customer) => customer.custno === "C0001");
  assert.equal(updated.custname, "Updated Name");
  assert.equal(updated.address, "Updated Address");
  assert.equal(updated.payterm, "45D");
  assert.equal(updated.is_deleted, false);
  assert.match(updated.stamp, /^EDIT Rich Admin /);
  assert.deepEqual(allowed.calls.auditRows, [{ action: "EDIT", action_by: "Rich Admin" }]);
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
  assert.equal(app.calls.rpc.length, 0);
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
