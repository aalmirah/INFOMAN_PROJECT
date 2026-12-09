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

const paymentRows = [
  {
    transno: "TR000003",
    orno: "OR000001",
    paydate: "2026-10-10",
    amount: "6.50",
    is_deleted: false,
    stamp: "ADD Verified Seller 2026-10-10",
    sale_total: "40.00",
    total_payments: "6.50",
    balance: "33.50",
    sales_total_unavailable: false,
    total_payments_unavailable: false,
  },
  {
    transno: "TR000003",
    orno: "OR000002",
    paydate: "2026-10-11",
    amount: "3.50",
    is_deleted: true,
    stamp: "DELETE Verified Seller 2026-10-11",
    sale_total: "40.00",
    total_payments: "6.50",
    balance: "33.50",
    sales_total_unavailable: false,
    total_payments_unavailable: false,
  },
];

function setup({
  role = "admin",
  moduleAllowed = true,
  rows = paymentRows,
  rpcError = null,
  mutationResult = true,
  mutationError = null,
  actorName = "Verified Seller",
} = {}) {
  const calls = { modules: [], rpcs: [] };
  const actor = {
    role,
    name: actorName,
    authUserId: "11111111-1111-4111-8111-111111111111",
  };
  const denied = {
    allowed: false,
    status: 403,
    error: "You do not have permission for this module.",
  };
  const supabase = {
    async rpc(name, args) {
      calls.rpcs.push({ name, args });
      if (name === "salespayment_list_with_totals") {
        if (rpcError) return { data: null, error: rpcError };
        const selected = rows.filter((row) =>
          args.p_status === "all" ||
          (args.p_status === "active" && row.is_deleted === false) ||
          (args.p_status === "inactive" && row.is_deleted === true),
        );
        return { data: selected, error: null };
      }
      if (name === "mutate_payment_with_actor") {
        return { data: mutationResult, error: mutationError };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
  };
  const dependencies = {
    "@/lib/auth/rights-authorization": {
      authorizeModule: async (code) => {
        calls.modules.push(code);
        return moduleAllowed
          ? { allowed: true, actor, rights: [] }
          : denied;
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
    route: loadRoute("../app/api/sales/[transno]/payments/route.ts", dependencies),
    context: { params: Promise.resolve({ transno: "TR000003" }) },
  };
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

test("Admin Payment list returns active and inactive records with calculated totals", async () => {
  const admin = setup({ role: "admin" });
  const response = await admin.route.GET(
    request("/api/sales/TR000003/payments"),
    admin.context,
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), {
    transNo: "TR000003",
    payments: [
      {
        orNo: "OR000001",
        payDate: "2026-10-10",
        amount: "6.50",
        status: "Active",
        stamp: "ADD Verified Seller 2026-10-10",
      },
      {
        orNo: "OR000002",
        payDate: "2026-10-11",
        amount: "3.50",
        status: "Inactive",
        stamp: "DELETE Verified Seller 2026-10-11",
      },
    ],
    salesTotal: "40.00",
    totalPayments: "6.50",
    balance: "33.50",
    salesTotalUnavailable: false,
    totalPaymentsUnavailable: false,
    balanceUnavailable: false,
    status: "all",
    permissions: { canMutate: true, canRestore: true },
  });
  assert.deepEqual(admin.calls.modules, ["SALES"]);
  assert.deepEqual(JSON.parse(JSON.stringify(admin.calls.rpcs[0])), {
    name: "salespayment_list_with_totals",
    args: {
      p_transno: "TR000003",
      p_status: "all",
      p_include_inactive_sale: true,
    },
  });
});

test("User Payment list is active-only and omits status and stamp", async () => {
  const user = setup({ role: "user" });
  const response = await user.route.GET(
    request("/api/sales/TR000003/payments"),
    user.context,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.payments, [{
    orNo: "OR000001",
    payDate: "2026-10-10",
    amount: "6.50",
  }]);
  assert.equal(Object.hasOwn(payload.payments[0], "status"), false);
  assert.equal(Object.hasOwn(payload.payments[0], "stamp"), false);
  assert.deepEqual(payload.permissions, { canMutate: false, canRestore: false });
  assert.deepEqual(JSON.parse(JSON.stringify(user.calls.rpcs[0].args)), {
    p_transno: "TR000003",
    p_status: "active",
    p_include_inactive_sale: false,
  });
});

test("Payment list filters by status and prevents User access to inactive records", async () => {
  const inactive = setup({ role: "admin" });
  const response = await inactive.route.GET(
    request("/api/sales/TR000003/payments?status=inactive"),
    inactive.context,
  );
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).payments.map((payment) => payment.orNo), [
    "OR000002",
  ]);
  assert.equal(inactive.calls.rpcs[0].args.p_status, "inactive");

  const user = setup({ role: "user" });
  const forbidden = await user.route.GET(
    request("/api/sales/TR000003/payments?status=inactive"),
    user.context,
  );
  assert.equal(forbidden.status, 403);
  assert.deepEqual(user.calls.rpcs, []);
});

test("Payment list requires Sales access and validates transaction and filter", async () => {
  const denied = setup({ moduleAllowed: false });
  assert.equal(
    (await denied.route.GET(
      request("/api/sales/TR000003/payments"),
      denied.context,
    )).status,
    403,
  );
  assert.deepEqual(denied.calls.rpcs, []);

  const invalidTransaction = setup();
  const invalidContext = { params: Promise.resolve({ transno: "not-a-sale" }) };
  assert.equal(
    (await invalidTransaction.route.GET(
      request("/api/sales/not-a-sale/payments"),
      invalidContext,
    )).status,
    400,
  );

  const invalidFilter = setup();
  assert.equal(
    (await invalidFilter.route.GET(
      request("/api/sales/TR000003/payments?status=unknown"),
      invalidFilter.context,
    )).status,
    400,
  );
});

test("Missing historical pricing makes Sales Total and Balance unavailable", async () => {
  const rows = [{
    ...paymentRows[0],
    sale_total: null,
    balance: null,
    sales_total_unavailable: true,
  }];
  const { route, context } = setup({ rows });
  const response = await route.GET(
    request("/api/sales/TR000003/payments"),
    context,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.salesTotal, null);
  assert.equal(payload.totalPayments, "6.50");
  assert.equal(payload.balance, null);
  assert.equal(payload.salesTotalUnavailable, true);
  assert.equal(payload.totalPaymentsUnavailable, false);
  assert.equal(payload.balanceUnavailable, true);
});

test("Empty Payment result retains zero total and the calculated Sales balance", async () => {
  const rows = [{
    ...paymentRows[0],
    orno: null,
    paydate: null,
    amount: null,
    is_deleted: null,
    stamp: null,
    total_payments: "0",
    balance: "40.00",
  }];
  const { route, context } = setup({ rows });
  const response = await route.GET(
    request("/api/sales/TR000003/payments"),
    context,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.payments, []);
  assert.equal(payload.totalPayments, "0");
  assert.equal(payload.balance, "40.00");
  assert.equal(payload.salesTotalUnavailable, false);
  assert.equal(payload.totalPaymentsUnavailable, false);
  assert.equal(payload.balanceUnavailable, false);
});

test("Active NULL Payment amount makes payment total and balance unavailable", async () => {
  const rows = [{
    ...paymentRows[0],
    paydate: null,
    amount: null,
    total_payments: null,
    balance: null,
    total_payments_unavailable: true,
  }];
  const { route, context } = setup({ rows });
  const response = await route.GET(
    request("/api/sales/TR000003/payments"),
    context,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.payments[0].payDate, null);
  assert.equal(payload.payments[0].amount, null);
  assert.equal(payload.salesTotal, "40.00");
  assert.equal(payload.totalPayments, null);
  assert.equal(payload.balance, null);
  assert.equal(payload.salesTotalUnavailable, false);
  assert.equal(payload.totalPaymentsUnavailable, true);
  assert.equal(payload.balanceUnavailable, true);
});

test("Inactive NULL Payment amount does not make active-payment totals unavailable", async () => {
  const rows = [
    paymentRows[0],
    {
      ...paymentRows[1],
      amount: null,
    },
  ];
  const { route, context } = setup({ rows });
  const response = await route.GET(
    request("/api/sales/TR000003/payments"),
    context,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.payments[1].amount, null);
  assert.equal(payload.totalPayments, "6.50");
  assert.equal(payload.balance, "33.50");
  assert.equal(payload.totalPaymentsUnavailable, false);
  assert.equal(payload.balanceUnavailable, false);
});

test("Payment list returns not found for missing or inactive Sales to User", async () => {
  const missing = setup({ rows: [] });
  assert.equal(
    (await missing.route.GET(
      request("/api/sales/TR000003/payments"),
      missing.context,
    )).status,
    404,
  );

  const inactiveSale = setup({ role: "user", rows: [] });
  assert.equal(
    (await inactiveSale.route.GET(
      request("/api/sales/TR000003/payments"),
      inactiveSale.context,
    )).status,
    404,
  );
});

test("Missing Payment RPCs are reported as migration unavailable", async () => {
  for (const code of ["42883", "PGRST202"]) {
    const query = setup({ rpcError: { code } });
    const queryResponse = await query.route.GET(
      request("/api/sales/TR000003/payments"),
      query.context,
    );
    assert.equal(queryResponse.status, 503);
    assert.match((await queryResponse.json()).error, /migration is applied/);

    const mutation = setup({ mutationError: { code } });
    const mutationResponse = await mutation.route.POST(
      request("/api/sales/TR000003/payments", {
        method: "POST",
        body: {
          orNo: "OR000099",
          payDate: "2026-10-12",
          amount: "123.45",
        },
      }),
      mutation.context,
    );
    assert.equal(mutationResponse.status, 503);
    assert.match((await mutationResponse.json()).error, /migration is applied/);
  }
});

test("Add Payment validates exact fields, ORNo length, ISO date, and numeric(10,2)", async () => {
  const invalidBodies = [
    { orNo: "OR1", payDate: "2026-10-10", amount: "1.00" },
    { orNo: "OR000001", payDate: "2026-02-29", amount: "1.00" },
    { orNo: "OR000001", payDate: "2026-10-10", amount: "one" },
    { orNo: "OR000001", payDate: "2026-10-10", amount: "1.001" },
    { orNo: "OR000001", payDate: "2026-10-10", amount: "100000000" },
    { orNo: "OR000001", payDate: "2026-10-10", amount: null },
    { orNo: "OR000001", payDate: "2026-10-10", amount: "1.00", transno: "TR000999" },
    { orNo: "OR000001", payDate: "2026-10-10", amount: "1.00", actor: "forged" },
  ];
  for (const body of invalidBodies) {
    const { route, context, calls } = setup();
    const response = await route.POST(
      request("/api/sales/TR000003/payments", { method: "POST", body }),
      context,
    );
    assert.equal(response.status, 400);
    assert.equal(calls.rpcs.length, 0);
  }
});

test("Payment POST requires same origin and Admin/Superadmin and uses route sale and verified actor", async () => {
  const body = {
    orNo: "OR000099",
    payDate: "2026-10-12",
    amount: "123.45",
  };
  const wrongOrigin = setup();
  assert.equal(
    (await wrongOrigin.route.POST(
      request("/api/sales/TR000003/payments", {
        method: "POST",
        body,
        origin: "https://attacker.invalid",
      }),
      wrongOrigin.context,
    )).status,
    403,
  );
  assert.deepEqual(wrongOrigin.calls.modules, []);

  const user = setup({ role: "user" });
  assert.equal(
    (await user.route.POST(
      request("/api/sales/TR000003/payments", { method: "POST", body }),
      user.context,
    )).status,
    403,
  );
  assert.deepEqual(user.calls.rpcs, []);

  for (const role of ["admin", "superadmin"]) {
    const created = setup({ role });
    const response = await created.route.POST(
      request("/api/sales/TR000003/payments", { method: "POST", body }),
      created.context,
    );
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
      success: true,
      action: "add",
      orNo: "OR000099",
    });
    assert.deepEqual(JSON.parse(JSON.stringify(created.calls.rpcs[0])), {
      name: "mutate_payment_with_actor",
      args: {
        p_action: "add",
        p_transno: "TR000003",
        p_orno: "OR000099",
        p_paydate: "2026-10-12",
        p_amount: "123.45",
        p_actor_name: "Verified Seller",
      },
    });
  }
});

test("Duplicate ORNo, missing Sales, and inactive Sales return explicit errors", async () => {
  const body = { orNo: "OR000001", payDate: "2026-10-12", amount: "5.00" };
  for (const [error, status, message] of [
    [{ code: "23505" }, 409, /already in use/],
    [{ code: "23503" }, 404, /transaction was not found/],
    [{ code: "23514" }, 409, /active Sales transaction/],
  ]) {
    const { route, context } = setup({ mutationError: error });
    const response = await route.POST(
      request("/api/sales/TR000003/payments", { method: "POST", body }),
      context,
    );
    assert.equal(response.status, status);
    assert.match((await response.json()).error, message);
  }
});

test("Payment delete and restore are soft mutations and restore is Admin/Superadmin-only", async () => {
  for (const role of ["admin", "superadmin"]) {
    for (const action of ["delete", "restore"]) {
      const { route, context, calls } = setup({ role });
      const response = await route.PATCH(
        request("/api/sales/TR000003/payments", {
          method: "PATCH",
          body: { action, orNo: "OR000002" },
        }),
        context,
      );
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(JSON.stringify(calls.rpcs[0])), {
        name: "mutate_payment_with_actor",
        args: {
          p_action: action,
          p_transno: "TR000003",
          p_orno: "OR000002",
          p_paydate: null,
          p_amount: null,
          p_actor_name: "Verified Seller",
        },
      });
    }
  }

  const user = setup({ role: "user" });
  assert.equal(
    (await user.route.PATCH(
      request("/api/sales/TR000003/payments", {
        method: "PATCH",
        body: { action: "restore", orNo: "OR000002" },
      }),
      user.context,
    )).status,
    403,
  );
  assert.deepEqual(user.calls.rpcs, []);
});

test("Payment mutation rejects bad origin, extra fields, invalid actions, and failed RPC values", async () => {
  const badOrigin = setup();
  assert.equal(
    (await badOrigin.route.PATCH(
      request("/api/sales/TR000003/payments", {
        method: "PATCH",
        body: { action: "delete", orNo: "OR000001" },
        origin: "https://attacker.invalid",
      }),
      badOrigin.context,
    )).status,
    403,
  );

  for (const body of [
    { action: "hard-delete", orNo: "OR000001" },
    { action: "delete", orNo: "OR000001", transno: "TR000999" },
    { action: "delete", orNo: "short" },
  ]) {
    const { route, context, calls } = setup();
    assert.equal(
      (await route.PATCH(
        request("/api/sales/TR000003/payments", { method: "PATCH", body }),
        context,
      )).status,
      400,
    );
    assert.deepEqual(calls.rpcs, []);
  }

  const notFound = setup({ mutationResult: false });
  assert.equal(
    (await notFound.route.PATCH(
      request("/api/sales/TR000003/payments", {
        method: "PATCH",
        body: { action: "restore", orNo: "OR000001" },
      }),
      notFound.context,
    )).status,
    404,
  );
});

test("Migration preflights legacy Payment schema and preserves row-level protections", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL(
      "../supabase/migration/dev21_payment_recording.sql",
      import.meta.url,
    )),
    "utf8",
  );
  assert.match(migration, /'amount', 'numeric'.*10::integer, 2::integer/s);
  assert.match(migration, /'stamp', 'character varying', 60::integer.*'YES'::text/);
  assert.match(migration, /payment.*PRIMARY KEY|Payment requires its existing ORNo primary key/s);
  assert.match(migration, /Payment requires its existing non-cascading Sales transaction foreign key/);
  assert.match(
    migration,
    /CREATE OR REPLACE FUNCTION public\.mutate_payment_with_actor\(\s*p_action text,\s*p_transno text,\s*p_orno text,\s*p_paydate date,\s*p_amount numeric,\s*p_actor_name text\s*\)/,
  );
  assert.match(migration, /payment_bd_block/);
  assert.match(migration, /payment_bt_block/);
  assert.match(
    migration,
    /UPDATE \(orno, paydate, amount, transno, is_deleted, stamp\)/,
  );
  assert.match(
    migration,
    /requested_role\(role_name\)[\s\S]*payment_column\(column_name\)[\s\S]*payment_column\.column_name,[\s\S]*'SELECT'[\s\S]*payment_column\.column_name,[\s\S]*'INSERT'[\s\S]*payment_column\.column_name,[\s\S]*'UPDATE'/,
  );
  assert.match(
    migration,
    /service_role lacks privileges required by the Sales Total dependency/,
  );
  assert.match(
    migration,
    /required_column\(table_name, column_name\)[\s\S]*has_column_privilege\([\s\S]*required_column\.column_name,[\s\S]*'SELECT'/,
  );
  assert.match(
    migration,
    /has_table_privilege\('service_role', 'public\.audit_log', 'INSERT'\)/,
  );
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.mutate_payment_with_actor\(\s*text, text, text, date, numeric, text\s*\)\s*TO service_role/);
  assert.doesNotMatch(migration, /p_auth_user_id|mutate_payment_with_actor\([^)]*uuid/);
  assert.match(migration, /NOT has_function_privilege\(\s*'service_role',\s*'public\.salespayment_list_with_totals\(text,text,boolean\)',\s*'EXECUTE'/);
  assert.match(migration, /NOT has_function_privilege\(\s*'service_role',\s*'public\.mutate_payment_with_actor\(text,text,text,date,numeric,text\)',\s*'EXECUTE'/);
  assert.match(migration, /GRANT SELECT \(orno, paydate, amount, transno, is_deleted, stamp\)[\s\S]*TO service_role/);
  assert.match(migration, /set_config\('app\.username', v_actor_name, true\)/);
  assert.match(migration, /p_action IN \('add', 'restore'\)[\s\S]*sale\.is_deleted[\s\S]*FOR UPDATE/);
  assert.match(migration, /UPDATE public\.payment\s+SET is_deleted/);
  assert.match(migration, /LEFT JOIN public\.payment AS payment[\s\S]*?AND payment\.is_deleted = false/);
  assert.match(migration, /payment\.orno IS NOT NULL AND payment\.amount IS NULL/);
  assert.doesNotMatch(migration, /CREATE SEQUENCE.*(?:payment|orno)|orno\s+DEFAULT/i);
  assert.doesNotMatch(migration, /ALTER TABLE public\.(payment|sales|salesdetail)/i);
  assert.doesNotMatch(migration, /DELETE FROM public\.payment/i);
  assert.doesNotMatch(migration, /UPDATE public\.(sales|salesdetail)/i);
});
