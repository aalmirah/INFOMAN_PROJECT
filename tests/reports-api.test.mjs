import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const source = fs.readFileSync(
  fileURLToPath(new URL("../app/api/reports/route.ts", import.meta.url)),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const reportRights = {
  "reports.product_master": "REPORT_PRODUCT_MASTER",
  "reports.active_employees": "REPORT_ACTIVE_EMPLOYEES",
  "reports.all_employees": "REPORT_ALL_EMPLOYEES",
  "reports.employee_job_history": "REPORT_EMPLOYEE_JOBHISTORY",
  "hr.access": "HR_ACCESS",
  "hr.job_history_view": "JOBHISTORY_VIEW",
};

const defaultTables = {
  product: [
    { prodcode: "P-001", description: "Active product", unit: "pc", is_deleted: false },
    { prodcode: "P-002", description: "Deleted product", unit: "ea", is_deleted: true },
  ],
  pricehist: [
    { prodcode: "P-001", effdate: "2026-03-10", unitprice: "25.50", is_deleted: false },
    { prodcode: "P-001", effdate: "2026-03-16", unitprice: "30.00", is_deleted: false },
    { prodcode: "P-001", effdate: "2026-03-14", unitprice: "40.00", is_deleted: true },
    { prodcode: "P-001", effdate: "2025-01-01", unitprice: "20.00", is_deleted: false },
    { prodcode: "P-002", effdate: "2026-03-10", unitprice: "99.00", is_deleted: false },
  ],
  employee: [
    { empno: "E-001", lastname: "Santos", firstname: "Maria", gender: "F", birthdate: "1995-04-12", hiredate: "2024-01-15", sepdate: null, is_deleted: false, stamp: "ADD Maria" },
    { empno: "E-002", lastname: "Reyes", firstname: "Daniel", gender: "M", birthdate: "1992-09-08", hiredate: "2024-03-01", sepdate: "2026-06-15", is_deleted: false, stamp: "ADD Daniel" },
    { empno: "E-003", lastname: "Garcia", firstname: "Miguel", gender: "M", birthdate: "1990-11-03", hiredate: "2023-08-01", sepdate: "2026-06-14", is_deleted: false, stamp: "ADD Miguel" },
    { empno: "E-004", lastname: "Deleted", firstname: "Employee", gender: "F", birthdate: null, hiredate: "2022-01-01", sepdate: null, is_deleted: true, stamp: "DELETE Employee" },
    { empno: "E-005", lastname: "No", firstname: "History", gender: "M", birthdate: null, hiredate: "2025-02-01", sepdate: null, is_deleted: false, stamp: "ADD History" },
    { empno: "E-006", lastname: "Inactive", firstname: "Employee", gender: "F", birthdate: null, hiredate: "2020-01-01", sepdate: null, is_deleted: true, stamp: "DELETE Inactive" },
  ],
  jobhistory: [
    { empno: "E-001", jobcode: "ANL", deptcode: "IT", effdate: "2024-01-01", salary: "900.00", is_deleted: false, stamp: "ADD analyst" },
    { empno: "E-001", jobcode: "MGR", deptcode: "HR", effdate: "2025-05-01", salary: "2000.00", is_deleted: false, stamp: "ADD manager" },
    { empno: "E-001", jobcode: "CLK", deptcode: "OPS", effdate: "2025-05-01", salary: "1000.00", is_deleted: false, stamp: "ADD clerk" },
    { empno: "E-001", jobcode: "FUT", deptcode: "IT", effdate: "2027-01-01", salary: "5000.00", is_deleted: false, stamp: "ADD future" },
    { empno: "E-001", jobcode: "OLD", deptcode: "HR", effdate: "2025-06-01", salary: "1500.00", is_deleted: true, stamp: "DELETE old" },
    { empno: "E-002", jobcode: "NOW", deptcode: "IT", effdate: "2026-06-15", salary: "3000.00", is_deleted: false, stamp: "ADD today" },
    { empno: "E-002", jobcode: "FUT", deptcode: "IT", effdate: "2026-06-16", salary: "4000.00", is_deleted: false, stamp: "ADD tomorrow" },
  ],
  job: [
    { jobcode: "ANL", jobdesc: "Analyst", is_deleted: false },
    { jobcode: "CLK", jobdesc: "Clerk", is_deleted: true },
    { jobcode: "FUT", jobdesc: "Future Job", is_deleted: false },
    { jobcode: "MGR", jobdesc: "Manager", is_deleted: false },
    { jobcode: "NOW", jobdesc: "Current Job", is_deleted: false },
    { jobcode: "OLD", jobdesc: "Old Job", is_deleted: false },
  ],
  department: [
    { deptcode: "HR", deptname: "Human Resources", is_deleted: false },
    { deptcode: "IT", deptname: "Technology", is_deleted: false },
    { deptcode: "OPS", deptname: "Operations", is_deleted: true },
  ],
};

function setup({
  role = "user",
  authorized = true,
  rights = [],
  tables = defaultTables,
  failedTables = [],
} = {}) {
  const rowsByTable = Object.fromEntries(
    Object.entries(tables).map(([table, rows]) => [
      table,
      rows.map((row) => ({ ...row })),
    ]),
  );
  const calls = {
    authorization: [],
    tables: [],
    selects: [],
    filters: [],
    orFilters: [],
    lteFilters: [],
    inFilters: [],
    orders: [],
    ranges: [],
  };
  const actor = { role, name: "Test User" };
  const granted = rights.map((code) => ({ code }));
  const authorization = authorized
    ? { allowed: true, actor, rights: granted }
    : { allowed: false, status: 403, error: "No Reports access." };

  function from(table) {
    calls.tables.push(table);
    const state = {
      columns: "",
      filters: [],
      orFilters: [],
      lteFilters: [],
      inFilters: [],
      orders: [],
      range: null,
    };
    const query = {
      select(columns) {
        state.columns = columns;
        calls.selects.push([table, columns]);
        return this;
      },
      eq(column, value) {
        state.filters.push([column, value]);
        calls.filters.push([table, column, value]);
        return this;
      },
      lte(column, value) {
        state.lteFilters.push([column, value]);
        calls.lteFilters.push([table, column, value]);
        return this;
      },
      or(expression) {
        state.orFilters.push(expression);
        calls.orFilters.push([table, expression]);
        return this;
      },
      in(column, values) {
        state.inFilters.push([column, values]);
        calls.inFilters.push([table, column, values]);
        return this;
      },
      order(column, options) {
        state.orders.push([column, options.ascending]);
        calls.orders.push([table, column, options.ascending]);
        return this;
      },
      range(from, to) {
        state.range = [from, to];
        calls.ranges.push([table, from, to]);
        return this;
      },
      then(resolve, reject) {
        if (failedTables.includes(table)) {
          return Promise.resolve({
            data: null,
            error: { code: "test-error" },
          }).then(resolve, reject);
        }
        let selected = (rowsByTable[table] ?? []).filter((row) =>
          state.filters.every(([column, value]) => row[column] === value) &&
          state.lteFilters.every(([column, value]) => row[column] <= value) &&
          state.inFilters.every(([column, values]) => values.includes(row[column])),
        );
        selected = selected.filter((row) =>
          state.orFilters.every((expression) => {
            const match = /^sepdate\.is\.null,sepdate\.gte\.(\d{4}-\d{2}-\d{2})$/.exec(expression);
            assert.ok(match, expression);
            return row.sepdate === null || row.sepdate >= match[1];
          }),
        );
        selected = [...selected].sort((left, right) => {
          for (const [column, ascending] of state.orders) {
            const comparison = String(left[column] ?? "").localeCompare(String(right[column] ?? ""));
            if (comparison !== 0) return ascending ? comparison : -comparison;
          }
          return 0;
        });
        if (state.range) {
          selected = selected.slice(state.range[0], state.range[1] + 1);
        }
        const columns = state.columns.split(",").map((column) => column.trim());
        const data = selected.map((row) =>
          Object.fromEntries(columns.map((column) => [column, row[column]])),
        );
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
    return query;
  }

  const exports = {};
  vm.runInThisContext(`(function(exports, require) { ${compiled}\n})`)(exports, (name) => {
    if (name === "@/lib/auth/rights-authorization") {
      return {
        authorizeModule: async (code) => {
          calls.authorization.push(code);
          return authorization;
        },
        hasGrantedRight: (grantedRights, rightCode) => grantedRights.some(
          (right) => right.code === rightCode || right.code === reportRights[rightCode],
        ),
      };
    }
    if (name === "@/lib/supabase/admin") {
      return { getSupabaseAdminClient: () => ({ from }) };
    }
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return { GET: exports.GET, calls };
}

function request(path = "/api/reports") {
  return new Request(`http://localhost${path}`);
}

function freezeDate(t, isoDate) {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date(isoDate),
  });
}

test("Product Master uses active products and the latest valid current price", async (t) => {
  freezeDate(t, "2026-03-15T12:00:00.000Z");
  const api = setup({ rights: [reportRights["reports.product_master"]] });
  const response = await api.GET(request("/api/reports?report=product-master"));

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.products, [{
    prodcode: "P-001",
    description: "Active product",
    unit: "pc",
    currentPrice: 25.5,
  }]);
  assert.ok(api.calls.filters.some(([table, column, value]) =>
    table === "product" && column === "is_deleted" && value === false,
  ));
  assert.ok(api.calls.filters.some(([table, column, value]) =>
    table === "pricehist" && column === "is_deleted" && value === false,
  ));
  assert.deepEqual(
    api.calls.lteFilters.find(([table, column]) => table === "pricehist" && column === "effdate"),
    ["pricehist", "effdate", "2026-03-15"],
  );
  assert.deepEqual(api.calls.orders, [
    ["product", "prodcode", true],
    ["pricehist", "prodcode", true],
    ["pricehist", "effdate", false],
  ]);
});

test("Active Employees exclude soft-deleted employees and follow separation-date and current-assignment rules", async (t) => {
  freezeDate(t, "2026-06-15T12:00:00.000Z");
  const api = setup({
    rights: [
      reportRights["reports.active_employees"],
      reportRights["hr.access"],
      reportRights["hr.job_history_view"],
    ],
  });
  const response = await api.GET(request("/api/reports?report=active-employees"));

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.employees.map((employee) => employee.empno), [
    "E-005",
    "E-002",
    "E-001",
  ]);
  const maria = payload.employees.find((employee) => employee.empno === "E-001");
  assert.equal(maria.gender, "F");
  assert.equal(maria.birthdate, "1995-04-12");
  assert.equal(maria.jobcode, "CLK");
  assert.equal(maria.jobdesc, "Clerk");
  assert.equal(maria.deptname, "Operations");
  assert.equal(maria.salary, 1000);
  assert.equal(payload.showSalary, true);
  assert.ok(api.calls.selects.some(([table, columns]) =>
    table === "employee" &&
    columns.includes("gender") &&
    columns.includes("birthdate"),
  ));
  const daniel = payload.employees.find((employee) => employee.empno === "E-002");
  assert.equal(daniel.jobcode, "NOW");
  const noHistory = payload.employees.find((employee) => employee.empno === "E-005");
  assert.equal(noHistory.jobcode, null);
  assert.equal(noHistory.salary, null);
  assert.ok(api.calls.orFilters.some(([table, expression]) =>
    table === "employee" && expression === "sepdate.is.null,sepdate.gte.2026-06-15",
  ));
  assert.ok(api.calls.filters.some(([table, column, value]) =>
    table === "employee" && column === "is_deleted" && value === false,
  ));
  assert.ok(api.calls.filters.some(([table, column, value]) =>
    table === "jobhistory" && column === "is_deleted" && value === false,
  ));
  assert.ok(api.calls.lteFilters.some(([table, column, date]) =>
    table === "jobhistory" && column === "effdate" && date === "2026-06-15",
  ));
  assert.deepEqual(
    api.calls.orders.filter(([table]) => table === "employee"),
    [
      ["employee", "lastname", true],
      ["employee", "firstname", true],
      ["employee", "empno", true],
    ],
  );
});

test("All Employees includes separated employees but applies soft-delete visibility", async () => {
  const userApi = setup({
    rights: [reportRights["reports.all_employees"]],
  });
  const userResponse = await userApi.GET(request("/api/reports?report=all-employees"));
  const userPayload = await userResponse.json();
  assert.equal(userResponse.status, 200);
  assert.deepEqual(userPayload.employees.map((employee) => employee.empno), [
    "E-003",
    "E-005",
    "E-002",
    "E-001",
  ]);
  assert.equal(userPayload.showAdminColumns, false);
  assert.ok(userPayload.employees.some((employee) => employee.sepdate === "2026-06-14"));
  assert.ok(userPayload.employees.every((employee) => !("status" in employee)));
  assert.ok(userPayload.employees.every((employee) => !("stamp" in employee)));
  assert.ok(userApi.calls.filters.some(([table, column, value]) =>
    table === "employee" && column === "is_deleted" && value === false,
  ));
  assert.deepEqual(userApi.calls.orders.filter(([table]) => table === "employee"), [
    ["employee", "lastname", true],
    ["employee", "firstname", true],
    ["employee", "empno", true],
  ]);

  const adminApi = setup({
    role: "admin",
    rights: [
      ...Object.values(reportRights),
      reportRights["hr.access"],
      reportRights["hr.job_history_view"],
    ],
  });
  const adminResponse = await adminApi.GET(request("/api/reports?report=all-employees"));
  const adminPayload = await adminResponse.json();
  assert.equal(adminResponse.status, 200);
  assert.ok(adminPayload.employees.some((employee) => employee.empno === "E-004"));
  assert.ok(adminPayload.employees.every((employee) => "status" in employee && "stamp" in employee));
});

test("Employee Job History requires a visible employee and returns chronological history", async () => {
  const api = setup({
    rights: [
      reportRights["reports.employee_job_history"],
      reportRights["hr.access"],
      reportRights["hr.job_history_view"],
    ],
  });
  const response = await api.GET(request(
    "/api/reports?report=employee-job-history&employeeNo=E-001",
  ));

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.selectedEmployee.empno, "E-001");
  assert.deepEqual(payload.records.map((record) => record.effdate), [
    "2024-01-01",
    "2025-05-01",
    "2025-05-01",
    "2027-01-01",
  ]);
  assert.equal(payload.records[1].jobdesc, "Clerk");
  assert.equal(payload.records[1].deptname, "Operations");
  assert.equal(payload.records[1].salary, 1000);
  assert.deepEqual(api.calls.orders.filter(([table]) =>
    table === "employee" || table === "jobhistory",
  ), [
    ["employee", "lastname", true],
    ["employee", "firstname", true],
    ["employee", "empno", true],
    ["jobhistory", "effdate", true],
    ["jobhistory", "jobcode", true],
    ["jobhistory", "deptcode", true],
  ]);
  assert.ok(api.calls.filters.some(([table, column, value]) =>
    table === "jobhistory" && column === "is_deleted" && value === false,
  ));
  assert.deepEqual(
    api.calls.authorization,
    ["REPORTS"],
    "the report permission does not depend on the operational HR job-history right",
  );
});

test("Admin Job History preserves inactive-record status and stamp visibility", async () => {
  const api = setup({
    role: "admin",
    rights: [
      ...Object.values(reportRights),
      reportRights["hr.access"],
      reportRights["hr.job_history_view"],
    ],
  });
  const response = await api.GET(request(
    "/api/reports?report=employee-job-history&employeeNo=E-001",
  ));
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(payload.records.map((record) => record.status), [
    "Active",
    "Active",
    "Active",
    "Inactive",
    "Active",
  ]);
  assert.ok(payload.records.every((record) => typeof record.stamp === "string"));
});

test("Employee reports require HR module access and View Job History for salary", async (t) => {
  freezeDate(t, "2026-06-15T12:00:00.000Z");
  const activeApi = setup({
    rights: [
      reportRights["reports.active_employees"],
      reportRights["hr.job_history_view"],
    ],
  });
  const activeResponse = await activeApi.GET(request("/api/reports?report=active-employees"));
  const activePayload = await activeResponse.json();
  assert.equal(activePayload.showSalary, false);
  assert.ok(activePayload.employees.every((employee) => !("salary" in employee)));
  assert.ok(!activeApi.calls.selects.some(([table, columns]) =>
    table === "jobhistory" && columns.includes("salary"),
  ));

  const historyApi = setup({
    rights: [
      reportRights["reports.employee_job_history"],
      reportRights["hr.access"],
    ],
  });
  const historyResponse = await historyApi.GET(request(
    "/api/reports?report=employee-job-history&employeeNo=E-001",
  ));
  const historyPayload = await historyResponse.json();
  assert.equal(historyPayload.showSalary, false);
  assert.ok(historyPayload.records.every((record) => !("salary" in record)));
  assert.ok(!historyApi.calls.selects.some(([table, columns]) =>
    table === "jobhistory" && columns.includes("salary"),
  ));
});

test("Reports hide unauthorized entries and enforce each report right on data requests", async () => {
  const api = setup({
    rights: [reportRights["reports.product_master"]],
  });
  const accessResponse = await api.GET(request("/api/reports"));
  assert.deepEqual(await accessResponse.json(), {
    reports: [{ id: "product-master", label: "Product Master List" }],
  });

  const deniedResponse = await api.GET(request(
    "/api/reports?report=all-employees",
  ));
  assert.equal(deniedResponse.status, 403);
  assert.deepEqual(api.calls.tables, []);

  for (const [reportId, right] of Object.entries({
    "product-master": reportRights["reports.product_master"],
    "active-employees": reportRights["reports.active_employees"],
    "all-employees": reportRights["reports.all_employees"],
    "employee-job-history": reportRights["reports.employee_job_history"],
  })) {
    const reportApi = setup({ rights: [reportRights["reports.product_master"]] });
    const response = await reportApi.GET(request(`/api/reports?report=${reportId}`));
    assert.equal(response.status, right === reportRights["reports.product_master"] ? 200 : 403);
  }

  const moduleDenied = setup({ authorized: false });
  assert.equal((await moduleDenied.GET(request("/api/reports"))).status, 403);
  assert.deepEqual(moduleDenied.calls.tables, []);
});

test("Invalid and out-of-scope employee requests are rejected", async () => {
  const api = setup({
    rights: [reportRights["reports.employee_job_history"]],
  });
  assert.equal(
    (await api.GET(request("/api/reports?report=unknown"))).status,
    400,
  );
  assert.equal(
    (await api.GET(request("/api/reports?report=employee-job-history&employeeNo=TOOLONG"))).status,
    400,
  );
  assert.equal(
    (await api.GET(request("/api/reports?report=employee-job-history&employeeNo=E-004"))).status,
    404,
  );
});

test("Report query failures return an explicit service error", async () => {
  const api = setup({
    rights: [reportRights["reports.product_master"]],
    failedTables: ["product"],
  });
  const response = await api.GET(request("/api/reports?report=product-master"));
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), {
    error: "Could not load Product Master List.",
  });
});
