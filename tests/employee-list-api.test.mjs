import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const source = fs.readFileSync(
  fileURLToPath(new URL("../app/api/employees/route.ts", import.meta.url)),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const fixtures = [
  { empno: "E-001", lastname: "Santos", firstname: "Maria", gender: "F", birthdate: "1995-04-12", hiredate: "2024-01-15", sepdate: null, is_deleted: false, stamp: "CREATED system 2025-12-31" },
  { empno: "E-002", lastname: "Reyes", firstname: "Daniel", gender: "M", birthdate: "1992-09-08", hiredate: "2024-03-01", sepdate: null, is_deleted: false, stamp: "CREATED system 2025-12-31" },
  { empno: "E-004", lastname: "Garcia", firstname: "Miguel", gender: "M", birthdate: "1990-11-03", hiredate: "2023-08-01", sepdate: "2025-12-31", is_deleted: true, stamp: "CREATED system 2025-12-31" },
];

function setup(role = "admin", authorized = true) {
  const rows = fixtures.map((row) => ({ ...row }));
  const calls = { module: null, selects: [], filters: [], searches: [] };
  const actor = { role, authUserId: "test-user", erpUserId: 1, name: "Test User" };
  const denial = { allowed: false, status: 403, error: "You do not have permission for this action." };
  const dependencies = {
    "@/lib/auth/rights-authorization": {
      authorizeModule: async (code) => {
        calls.module = code;
        return authorized
          ? { allowed: true, actor, rights: [] }
          : denial;
      },
      hasGrantedRight: () => false,
    },
    "@/lib/user-management/request": {
      isSameOriginRequest: () => true,
      readJsonRequestBody: async () => null,
    },
    "@/lib/human-resources/employee-validation": {
      parseEmployeeFields() {
        throw new Error("Employee mutation parsing is not used by GET.");
      },
      validateEmployeeForm() {
        throw new Error("Employee mutation validation is not used by GET.");
      },
    },
    "@/lib/human-resources/employee-mutation-authorization": {
      authorizeEmployeeMutation() {
        throw new Error("Employee mutation authorization is not used by GET.");
      },
    },
    "@/lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        from(table) {
          assert.equal(table, "employee");
          const state = { columns: "", head: false, filters: [], search: "", order: null };
          const execute = () => {
            let selected = rows.filter((row) =>
              state.filters.every(([column, value]) => row[column] === value),
            );
            if (state.search) {
              const expressions = state.search.split(",");
              selected = selected.filter((row) =>
                expressions.some((expression) => {
                  const match = /^(empno|lastname|firstname)\.ilike\.\*(.*)\*$/.exec(expression);
                  assert.ok(match);
                  return (row[match[1]] ?? "").toLowerCase().includes(match[2].toLowerCase());
                }),
              );
            }
            if (state.order) {
              selected = [...selected].sort((a, b) => a[state.order].localeCompare(b[state.order]));
            }
            if (state.head) {
              return Promise.resolve({ data: null, count: selected.length, error: null });
            }
            const columns = state.columns.split(",").map((column) => column.trim());
            calls.selects.push(state.columns);
            return Promise.resolve({
              data: selected.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]]))),
              error: null,
            });
          };
          const query = {
            select(columns, options = {}) {
              state.columns = columns;
              state.head = options?.head === true;
              return this;
            },
            eq(column, value) {
              state.filters.push([column, value]);
              calls.filters.push([column, value]);
              return this;
            },
            or(expression) {
              state.search = expression;
              calls.searches.push(expression);
              return this;
            },
            order(column) {
              state.order = column;
              return this;
            },
            then(resolve, reject) {
              return execute().then(resolve, reject);
            },
          };
          return query;
        },
      }),
    },
  };
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require(name) {
      if (!Object.hasOwn(dependencies, name)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    Response,
    URL,
    console: { error() {} },
  });
  return { route: exports, calls };
}

test("Employee GET combines search and status filters with role-specific fields", async () => {
  const { route, calls } = setup("admin");
  const response = await route.GET(new Request("http://localhost/api/employees?search=maria&status=active"));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.employees.map((row) => row.empno), ["E-001"]);
  assert.equal(payload.status, "active");
  assert.deepEqual(payload.statusCounts, { all: 3, active: 2, inactive: 1 });
  assert.equal(calls.module, "HR");
  assert.ok(calls.selects.includes("empno,lastname,firstname,gender,birthdate,hiredate,sepdate,is_deleted,stamp"));
  assert.ok(calls.filters.some(([column, value]) => column === "is_deleted" && value === false));
  assert.equal(payload.employees[0].status, "Active");
  assert.equal("is_deleted" in payload.employees[0], false);
  assert.equal(calls.searches.length, 1);
});

test("Admin status filters and counts map to is_deleted", async () => {
  const { route, calls } = setup("admin");
  const inactive = await route.GET(new Request("http://localhost/api/employees?status=inactive"));
  assert.equal(inactive.status, 200);
  const payload = await inactive.json();
  assert.deepEqual(payload.employees.map((row) => row.empno), ["E-004"]);
  assert.equal(payload.employees[0].status, "Inactive");
  assert.ok(calls.filters.some(([column, value]) => column === "is_deleted" && value === true));
  assert.ok(calls.filters.some(([column, value]) => column === "is_deleted" && value === false));
  assert.ok(calls.filters.every(([column]) => column !== "status"));

  const all = setup("admin");
  const allResponse = await all.route.GET(new Request("http://localhost/api/employees?status=all"));
  assert.equal(allResponse.status, 200);
  assert.equal((await allResponse.json()).employees.length, 3);
  assert.equal(all.calls.filters.length, 2, "All results have no list status filter; counts still filter by is_deleted");
});

test("Regular users always receive active employees regardless of requested status", async () => {
  const active = setup("user");
  const activeResponse = await active.route.GET(new Request("http://localhost/api/employees"));
  assert.equal(activeResponse.status, 200);
  const activePayload = await activeResponse.json();
  assert.equal(activePayload.status, "active");
  assert.equal(activePayload.statusCounts, null);
  assert.equal(activePayload.permissions.showAdminColumns, false);
  assert.equal(activePayload.permissions.canAdd, false);
  assert.equal(activePayload.permissions.canEdit, false);
  assert.ok(active.calls.filters.some(([column, value]) => column === "is_deleted" && value === false));
  assert.ok(active.calls.selects.includes("empno,lastname,firstname,gender,birthdate,hiredate,sepdate"));

  for (const requestedStatus of ["all", "inactive"]) {
    const user = setup("user");
    const response = await user.route.GET(
      new Request(`http://localhost/api/employees?status=${requestedStatus}`),
    );
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.status, "active");
    assert.ok(payload.employees.every((row) => row.empno !== "E-004"));
    assert.ok(user.calls.filters.some(([column, value]) => column === "is_deleted" && value === false));
  }
});

test("Invalid status and unauthorized module access are rejected", async () => {
  const { route } = setup("admin");
  assert.equal((await route.GET(new Request("http://localhost/api/employees?status=deleted"))).status, 400);

  const denied = setup("admin", false);
  assert.equal((await denied.route.GET(new Request("http://localhost/api/employees"))).status, 403);
});
