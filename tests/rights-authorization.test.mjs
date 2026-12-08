import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const actorId = "11111111-1111-4111-8111-111111111111";
const catalogue = {
  CUSTOMER: {
    "customers.add": "CUSTOMER_ADD", "customers.edit": "CUSTOMER_EDIT",
    "customers.delete": "CUSTOMER_DELETE",
  },
  PRODUCT: {
    "products.add": "PRODUCT_ADD", "products.edit": "PRODUCT_EDIT",
    "products.delete": "PRODUCT_DELETE", "products.price_add": "PRICE_ADD",
    "products.price_edit": "PRICE_EDIT", "products.price_delete": "PRICE_DELETE",
  },
  HR: {
    "hr.job_add": "JOB_ADD", "hr.job_edit": "JOB_EDIT", "hr.job_delete": "JOB_DELETE",
    "hr.department_add": "DEPARTMENT_ADD", "hr.department_edit": "DEPARTMENT_EDIT",
    "hr.department_delete": "DEPARTMENT_DELETE", "hr.employee_add": "EMPLOYEE_ADD",
    "hr.employee_edit": "EMPLOYEE_EDIT", "hr.employee_delete": "EMPLOYEE_DELETE",
    "hr.job_history_view": "JOBHISTORY_VIEW", "hr.job_history_add": "JOBHISTORY_ADD",
    "hr.job_history_edit": "JOBHISTORY_EDIT", "hr.job_history_delete": "JOBHISTORY_DELETE",
  },
  SALES: {
    "sales.sale_add": "SALE_ADD", "sales.sale_edit": "SALE_EDIT", "sales.sale_delete": "SALE_DELETE",
    "sales.sale_detail_view": "SALEDETAIL_VIEW", "sales.sale_detail_add": "SALEDETAIL_ADD",
    "sales.sale_detail_edit": "SALEDETAIL_EDIT", "sales.sale_detail_delete": "SALEDETAIL_DELETE",
  },
  REPORTS: {
    "reports.top_customers": "REPORT_TOP_CUSTOMERS", "reports.product_master": "REPORT_PRODUCT_MASTER",
    "reports.top_products": "REPORT_TOP_PRODUCTS", "reports.active_employees": "REPORT_ACTIVE_EMPLOYEES",
    "reports.all_employees": "REPORT_ALL_EMPLOYEES",
    "reports.employee_job_history": "REPORT_EMPLOYEE_JOBHISTORY", "reports.top_sales": "REPORT_TOP_SALES",
  },
};
const moduleAccessCodes = {
  CUSTOMER: ["CUSTOMER_ACCESS", "customers.view", "customers.access"],
  PRODUCT: ["PRODUCT_ACCESS", "products.access"],
  HR: ["HR_ACCESS", "hr.access"],
  SALES: ["SALES_ACCESS", "sales.access"],
  REPORTS: ["REPORTS_ACCESS", "reports.access"],
};

function setup({ role = "user", profileChanges = {}, accountChanges = {}, granted = [],
  inactiveRight, inactiveModule, session = true, email = "test@example.invalid",
  databaseError, qaRight = false } = {}) {
  const moduleRows = Object.keys(catalogue).map((code, index) => ({
    module_id: index + 1, code, status: code === inactiveModule ? "Inactive" : "Active",
  }));
  const rightRows = moduleRows.flatMap((row) => {
    const accessCode = qaRight
      ? row.code === "CUSTOMER" ? "customers.view"
        : row.code === "PRODUCT" ? "products.access"
          : `${row.code.toLowerCase()}.access`
      : `${row.code}_ACCESS`;
    const accessAction = row.code === "CUSTOMER" && qaRight ? "VIEW" : "ACCESS";
    return [
      {
        module_id: row.module_id,
        code: accessCode,
        action: accessAction,
        label: "Module Access",
        status: accessCode === inactiveRight ? "Inactive" : "Active",
      },
      ...Object.entries(catalogue[row.code]).map(([dotted, code]) => ({
        module_id: row.module_id,
        code: qaRight ? dotted : code,
        action: "ACTION",
        label: code,
        status: code === inactiveRight ? "Inactive" : "Active",
      })),
    ];
  });
  const tables = {
    app_user: [{ auth_user_id: actorId, user_id: 7, role_id: 1, status: "Active", is_blocked: false, ...accountChanges }],
    role: [{ role_id: 1, name: role, status: "Active" }],
    module: moduleRows,
    rights: rightRows,
    v_user_effective_rights: granted.map((right_code) => ({ user_id: 7, right_code, granted: true })),
  };
  const profile = {
    role, firstName: "Test", lastName: "User", approvalStatus: "approved",
    isActive: true, isBlocked: false, mustChangePassword: false, ...profileChanges,
  };
  const admin = {
    from(table) {
      let rows = tables[table];
      assert.ok(rows, `Unexpected table ${table}`);
      const response = () => ({
        data: rows, error: databaseError === table ? { code: "test-error" } : null,
      });
      return {
        select() { return this; },
        eq(column, value) { rows = rows.filter((row) => row[column] === value); return this; },
        async maybeSingle() { const result = response(); return { ...result, data: result.data[0] ?? null }; },
        then(resolve, reject) { return Promise.resolve(response()).then(resolve, reject); },
      };
    },
  };
  const source = fs.readFileSync(fileURLToPath(new URL("../lib/auth/rights-authorization.ts", import.meta.url)), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  const dependencies = {
    "server-only": {},
    "@supabase/ssr": { createServerClient: () => ({
      auth: { getUser: async () => ({
        data: { user: session ? { id: actorId, email } : null },
        error: null,
      }) },
    }) },
    "next/headers": { cookies: async () => ({ getAll: () => [], set() {} }) },
    "@/lib/auth/profile": { getAuthProfile: async () => ({ profile, error: null }) },
    "@/lib/supabase/auth-user-fetch": { authUserFetch: fetch },
    "@/lib/supabase/admin": { getSupabaseAdminClient: () => admin },
    "@/lib/user-management/rights": {
      isRightsModuleCode: (code) => Object.hasOwn(catalogue, code),
      isModuleAccessRight: (moduleCode, rightCode) =>
        moduleAccessCodes[moduleCode]?.includes(rightCode) ?? false,
    },
  };
  vm.runInNewContext(compiled, {
    exports, require: (name) => {
      if (!Object.hasOwn(dependencies, name)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-key", SUPABASE_SECRET_KEY: "test-secret" } },
    console: { error() {} },
  });
  return exports;
}

test("all 36 active database codes map to their specific DEV07 actions", async () => {
  for (const [moduleCode, entries] of Object.entries(catalogue)) {
    for (const [dotted, code] of Object.entries(entries)) {
      const auth = setup({ granted: [`${moduleCode}_ACCESS`, code] });
      assert.equal((await auth.authorizeRight(dotted)).allowed, true, `${dotted} -> ${code}`);
      const actionOnly = setup({ granted: [code] });
      assert.equal(
        (await actionOnly.authorizeRight(dotted)).status,
        403,
        `${dotted} must require Module Access`,
      );
    }
  }
});

test("Admin and Superadmin receive implicit access to all active operational rights", async () => {
  for (const role of ["admin", "superadmin"]) {
    const auth = setup({ role });
    for (const [moduleCode, entries] of Object.entries(catalogue)) {
      assert.equal(
        (await auth.authorizeModule(moduleCode)).allowed,
        true,
        `${role} must access ${moduleCode}`,
      );
      for (const right of Object.keys(entries)) {
        assert.equal(
          (await auth.authorizeRight(right)).allowed,
          true,
          `${role} must have ${right} without individual grants`,
        );
      }
    }
  }
});

test("System Settings is Superadmin-only and excluded from Admin's implicit access", async () => {
  const admin = setup({ role: "admin" });
  for (const moduleCode of Object.keys(catalogue)) {
    assert.equal((await admin.authorizeModule(moduleCode)).allowed, true);
  }
  assert.equal((await admin.authorizeModule("SYSTEM_SETTINGS")).status, 403);

  const superadmin = setup({ role: "superadmin" });
  assert.equal((await superadmin.authorizeModule("SYSTEM_SETTINGS")).allowed, true);

  const user = setup({ granted: ["CUSTOMER_ACCESS"] });
  assert.equal((await user.authorizeModule("CUSTOMER")).allowed, true);
  assert.equal((await user.authorizeModule("SYSTEM_SETTINGS")).status, 403);
});

test("missing and inactive rights fail closed", async () => {
  assert.equal((await setup().authorizeRight("customers.view")).status, 403);
  assert.equal((await setup({ granted: ["CUSTOMER_ADD"], inactiveRight: "CUSTOMER_ADD" }).authorizeRight("customers.add")).status, 403);
  assert.equal((await setup({ granted: ["CUSTOMER_ADD"], inactiveModule: "CUSTOMER" }).authorizeModule("CUSTOMER")).status, 403);
  assert.equal((await setup({ granted: ["CUSTOMER_EDIT"] }).authorizeRight("customers.add")).status, 403);
  assert.equal((await setup().authorizeRight("customers.invalid")).status, 403);
});

test("QA dotted catalogue remains supported without granting a different action", async () => {
  const auth = setup({
    granted: ["products.access", "products.price_add"],
    qaRight: true,
  });
  assert.equal((await auth.authorizeRight("products.price_add")).allowed, true);
  assert.equal((await auth.authorizeRight("products.price_edit")).status, 403);
});

test("Module Access grants module-only access while actions remain independent", async () => {
  const defaultCustomerAccess = setup({ granted: ["CUSTOMER_ACCESS"] });
  assert.equal((await defaultCustomerAccess.authorizeModule("CUSTOMER")).allowed, true);
  assert.equal((await defaultCustomerAccess.authorizeRight("customers.add")).status, 403);

  const customerView = setup({ qaRight: true, granted: ["customers.view"] });
  assert.equal((await customerView.authorizeModule("CUSTOMER")).allowed, true);
  assert.equal((await customerView.authorizeRight("customers.view")).allowed, true);
  for (const action of ["customers.add", "customers.edit", "customers.delete"]) {
    assert.equal((await customerView.authorizeRight(action)).status, 403);
  }

  const moduleOnly = setup({ granted: ["PRODUCT_ACCESS"] });
  assert.equal((await moduleOnly.authorizeModule("PRODUCT")).allowed, true);
  assert.equal((await moduleOnly.authorizeModule("CUSTOMER")).status, 403);
  assert.equal((await moduleOnly.authorizeRight("products.add")).status, 403);

  for (const [module, accessRight, action] of [
    ["HR", "HR_ACCESS", "hr.job_add"],
    ["SALES", "SALES_ACCESS", "sales.sale_add"],
    ["REPORTS", "REPORTS_ACCESS", "reports.top_customers"],
  ]) {
    const accessOnly = setup({ granted: [accessRight] });
    assert.equal((await accessOnly.authorizeModule(module)).allowed, true, `${module} module access`);
    assert.equal((await accessOnly.authorizeRight(action)).status, 403, `${module} action`);
  }

  for (const [module, right, action] of [
    ["CUSTOMER", "CUSTOMER_ADD", "customers.add"],
    ["PRODUCT", "PRODUCT_ADD", "products.add"],
    ["HR", "JOB_ADD", "hr.job_add"],
    ["SALES", "SALE_ADD", "sales.sale_add"],
    ["REPORTS", "REPORT_TOP_CUSTOMERS", "reports.top_customers"],
  ]) {
    const actionOnly = setup({ granted: [right] });
    assert.equal((await actionOnly.authorizeModule(module)).status, 403, `${module} access`);
    assert.equal((await actionOnly.authorizeRight(action)).status, 403, `${module} action without access`);
    const grantedAction = setup({ granted: [`${module}_ACCESS`, right] });
    assert.equal((await grantedAction.authorizeRight(action)).allowed, true, `${module} action`);
  }

  assert.equal((await setup({ role: "admin" }).authorizeModule("CUSTOMER")).allowed, true);
  assert.equal((await setup({ role: "admin" }).authorizeRight("customers.add")).allowed, true);
});

test("authentication, profile, ERP link, and role are checked before authorization", async () => {
  assert.equal((await setup({ session: false }).authorizeActor()).status, 401);
  for (const profileChanges of [
    { isActive: false }, { isBlocked: true }, { approvalStatus: "pending" },
    { mustChangePassword: true }, { role: "other" },
  ]) {
    assert.equal((await setup({ profileChanges }).authorizeActor()).status, 403);
  }
  for (const accountChanges of [
    { is_blocked: true }, { is_blocked: null }, { status: "Inactive" },
    { auth_user_id: "different" }, { role_id: 2 },
  ]) {
    assert.equal((await setup({ accountChanges }).authorizeActor()).status, 403);
  }
  assert.equal((await setup({ databaseError: "role" }).authorizeActor()).status, 503);
  assert.equal((await setup({ databaseError: "rights" }).authorizeRight("customers.add")).status, 503);
});

test("actor identity uses a profile name or verified email and never a generic fallback", async () => {
  const profileName = await setup().authorizeActor();
  assert.equal(profileName.actor.name, "Test User");

  const emailFallback = await setup({
    profileChanges: { firstName: null, lastName: null },
  }).authorizeActor();
  assert.equal(emailFallback.actor.name, "test@example.invalid");

  const missingIdentity = await setup({
    profileChanges: { firstName: null, lastName: null },
    email: null,
  }).authorizeActor();
  assert.equal(missingIdentity.allowed, false);
  assert.equal(missingIdentity.status, 403);
});
