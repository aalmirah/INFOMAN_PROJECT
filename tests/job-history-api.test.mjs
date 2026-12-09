import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

function read(relativePath) {
  return fs.readFileSync(
    fileURLToPath(new URL(relativePath, import.meta.url)),
    "utf8",
  );
}

function compile(source, requireModule, globals = {}) {
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const exports = {};
  vm.runInNewContext(
    `(function(exports, require) { ${compiled}\n})`,
    { ...globals },
  )(exports, requireModule);
  return exports;
}

const employeeNo = "E-001";
const actorId = "11111111-1111-4111-8111-111111111111";
const rights = {
  "hr.job_history_view": "JOBHISTORY_VIEW",
  "hr.job_history_add": "JOBHISTORY_ADD",
  "hr.job_history_edit": "JOBHISTORY_EDIT",
  "hr.job_history_delete": "JOBHISTORY_DELETE",
};
const fixtures = [
  {
    empno: employeeNo,
    jobcode: "MGR",
    effdate: "2025-01-01",
    salary: 60000,
    deptcode: "HRD",
    is_deleted: false,
    stamp: "ADD Maria Santos 2025-01-01 09:00 AM",
  },
  {
    empno: employeeNo,
    jobcode: "PRES",
    effdate: "2099-01-01",
    salary: 90000,
    deptcode: "EXC",
    is_deleted: false,
    stamp: "ADD Maria Santos 2025-01-01 09:00 AM",
  },
  {
    empno: employeeNo,
    jobcode: "CLK1",
    effdate: "2020-01-01",
    salary: 40000,
    deptcode: "HRD",
    is_deleted: true,
    stamp: "DELETE Maria Santos 2025-01-01 09:00 AM",
  },
  {
    empno: "E-002",
    jobcode: "ANYS",
    effdate: "2025-06-01",
    salary: 70000,
    deptcode: "IT",
    is_deleted: false,
    stamp: "ADD Maria Santos 2025-06-01 09:00 AM",
  },
];

function setup({
  role = "admin",
  grants = [],
  authorized = true,
  deniedStatus = 403,
  profile = { first_name: "Maria", last_name: "Santos" },
  employeeExists = true,
  rpcResult = { data: true, error: null },
  rows = fixtures,
} = {}) {
  const storedRows = rows.map((row) => ({ ...row }));
  const calls = {
    rights: [],
    profileLookups: 0,
    employeeLookups: [],
    selects: [],
    filters: [],
    orders: [],
    rpcs: [],
  };
  const supabase = {
    from(table) {
      if (table === "profiles") {
        calls.profileLookups += 1;
        return {
          select(columns) {
            assert.equal(columns, "first_name, last_name");
            return this;
          },
          eq(column, value) {
            assert.equal(column, "id");
            assert.equal(value, actorId);
            return this;
          },
          async maybeSingle() {
            return { data: profile, error: null };
          },
        };
      }

      if (table === "employee") {
        const filters = [];
        return {
          select(columns) {
            assert.equal(columns, "empno");
            return this;
          },
          eq(column, value) {
            filters.push([column, value]);
            return this;
          },
          async maybeSingle() {
            calls.employeeLookups.push(filters);
            return {
              data: employeeExists ? { empno: filters[0][1] } : null,
              error: null,
            };
          },
        };
      }

      assert.equal(table, "jobhistory");
      const state = { columns: "", filters: [], orders: [] };
      const query = {
        select(columns) {
          state.columns = columns;
          calls.selects.push(columns);
          return this;
        },
        eq(column, value) {
          state.filters.push([column, value]);
          calls.filters.push([column, value]);
          return this;
        },
        order(column, options) {
          state.orders.push([column, options.ascending]);
          calls.orders.push([column, options.ascending]);
          return this;
        },
        then(resolve, reject) {
          const selected = storedRows
            .filter((row) => state.filters.every(([column, value]) => row[column] === value))
            .sort((left, right) => {
              for (const [column, ascending] of state.orders) {
                const comparison = String(left[column]).localeCompare(String(right[column]));
                if (comparison !== 0) return ascending ? comparison : -comparison;
              }
              return 0;
            })
            .map((row) => Object.fromEntries(
              state.columns.split(",").map((column) => {
                const key = column.trim();
                return [key, row[key]];
              }),
            ));
          return Promise.resolve({ data: selected, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc(name, args) {
      calls.rpcs.push({ name, args });
      return rpcResult;
    },
  };

  const validation = compile(
    read("../lib/human-resources/job-history-validation.ts"),
    () => {
      throw new Error("Unexpected validation dependency.");
    },
  );
  const mutationAuthorization = compile(
    read("../lib/human-resources/job-history-mutation-authorization.ts"),
    (name) => {
      if (name === "server-only") return {};
      if (name === "@/lib/auth/rights-authorization") {
        return {
          authorizeRight: async (right) => {
            calls.rights.push(right);
            const permitted = role === "admin" || role === "superadmin" ||
              grants.includes(right) || grants.includes(rights[right]);
            return authorized && permitted
              ? { allowed: true, actor: { authUserId: actorId, role } }
              : {
                allowed: false,
                status: deniedStatus,
                error: "You do not have permission for this action.",
              };
          },
        };
      }
      if (name === "@/lib/supabase/admin") {
        return { getSupabaseAdminClient: () => supabase };
      }
      throw new Error(`Unexpected mutation authorization dependency: ${name}`);
    },
  );

  const dependencies = {
    "@/lib/auth/rights-authorization": {
      authorizeRight: async (right) => {
        calls.rights.push(right);
        const permitted = role === "admin" || role === "superadmin" ||
          grants.includes(right) || grants.includes(rights[right]);
        return authorized && permitted
          ? {
            allowed: true,
            actor: { authUserId: actorId, role },
          }
          : {
            allowed: false,
            status: deniedStatus,
            error: "You do not have permission for this action.",
          };
      },
    },
    "@/lib/human-resources/job-history-mutation-authorization": mutationAuthorization,
    "@/lib/human-resources/job-history-validation": validation,
    "@/lib/user-management/request": {
      isSameOriginRequest(request) {
        return request.headers.get("origin") === new URL(request.url).origin;
      },
      async readJsonRequestBody(request) {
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

  const loadRoute = (relativePath) => compile(
    read(relativePath),
    (name) => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      throw new Error(`Unexpected route dependency: ${name}`);
    },
    { Response, URL, console: { error() {} } },
  );

  return {
    calls,
    rows: storedRows,
    historyRoute: loadRoute("../app/api/employees/[empno]/job-history/route.ts"),
    recordRoute: loadRoute(
      "../app/api/employees/[empno]/job-history/[jobcode]/[effdate]/route.ts",
    ),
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

function context(params = {}) {
  return { params: Promise.resolve({ empno: employeeNo, ...params }) };
}

const validInput = {
  jobcode: "PR2",
  deptcode: "IT",
  effdate: "2026-03-15",
  salary: "52000.50",
};

test("Admin and Superadmin can view active and deleted history for only the selected employee", async () => {
  for (const role of ["admin", "superadmin"]) {
    const { historyRoute, calls } = setup({ role });
    const response = await historyRoute.GET(
      request(`/api/employees/${employeeNo}/job-history`),
      context(),
    );
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(
      payload.jobHistory.map((row) => row.effdate),
      ["2099-01-01", "2025-01-01", "2020-01-01"],
    );
    assert.equal(payload.jobHistory[0].salary, 90000);
    assert.ok(payload.jobHistory.every((row) => !Object.hasOwn(row, "is_current")));
    assert.equal(payload.jobHistory.at(-1).status, "Inactive");
    assert.equal(typeof payload.jobHistory.at(-1).stamp, "string");
    assert.equal(calls.rights[0], "hr.job_history_view");
    assert.deepEqual(calls.filters, [["empno", employeeNo]]);
    assert.deepEqual(calls.orders, [["effdate", false], ["jobcode", true]]);
  }
});

test("Regular Users with View Job History see only active rows and no admin fields", async () => {
  const { historyRoute, calls } = setup({
    role: "user",
    grants: ["JOBHISTORY_VIEW"],
  });
  const response = await historyRoute.GET(
    request(`/api/employees/${employeeNo}/job-history`),
    context(),
  );
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.jobHistory.length, 2);
  assert.equal(
    payload.jobHistory.find((row) => row.effdate === "2025-01-01").salary,
    60000,
  );
  assert.ok(payload.jobHistory.every((row) => row.status === undefined && row.stamp === undefined));
  assert.deepEqual(calls.selects, ["empno,jobcode,effdate,salary,deptcode"]);
  assert.ok(calls.filters.some(([column, value]) => column === "is_deleted" && value === false));
  assert.ok(calls.filters.some(([column, value]) => column === "empno" && value === employeeNo));

  const denied = setup({ role: "user", grants: [] });
  const deniedResponse = await denied.historyRoute.GET(
    request(`/api/employees/${employeeNo}/job-history`),
    context(),
  );
  assert.equal(deniedResponse.status, 403);
  const deniedPayload = await deniedResponse.json();
  assert.equal(Object.hasOwn(deniedPayload, "jobHistory"), false);
  assert.equal(JSON.stringify(deniedPayload).includes("salary"), false);
  assert.equal(JSON.stringify(deniedPayload).includes("60000"), false);
  assert.equal(deniedResponse.headers.get("cache-control"), "no-store");
  assert.deepEqual(denied.calls.rights, ["hr.job_history_view"]);
  assert.equal(denied.calls.employeeLookups.length, 0);
});

test("GET rejects missing employees and does not expose another employee's records", async () => {
  const missing = setup({ employeeExists: false });
  const response = await missing.historyRoute.GET(
    request(`/api/employees/${employeeNo}/job-history`),
    context(),
  );
  assert.equal(response.status, 404);
  assert.equal(missing.calls.selects.length, 0);
});

test("Admin Add uses the actor RPC with path Employee and profile-derived actor", async () => {
  const { historyRoute, calls } = setup({ role: "admin" });
  const response = await historyRoute.POST(
    request(`/api/employees/${employeeNo}/job-history`, {
      method: "POST",
      body: validInput,
    }),
    context(),
  );

  assert.equal(response.status, 201);
  assert.equal(calls.rights[0], "hr.job_history_add");
  assert.equal(calls.profileLookups, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.rpcs[0])), {
    name: "mutate_jobhistory_with_actor",
    args: {
      p_action: "add",
      p_empno: employeeNo,
      p_source_jobcode: null,
      p_source_effdate: null,
      p_jobcode: "PR2",
      p_effdate: "2026-03-15",
      p_salary: 52000.5,
      p_deptcode: "IT",
      p_actor_name: "Maria Santos",
    },
  });
});

test("Regular User with Add Job History permission can add using the path Employee", async () => {
  const { historyRoute, calls } = setup({
    role: "user",
    grants: ["JOBHISTORY_ADD"],
  });
  const response = await historyRoute.POST(
    request(`/api/employees/${employeeNo}/job-history`, {
      method: "POST",
      body: validInput,
    }),
    context(),
  );
  assert.equal(response.status, 201);
  assert.equal(calls.rights[0], "hr.job_history_add");
  assert.equal(calls.rpcs[0].args.p_empno, employeeNo);
  assert.equal(calls.rpcs[0].args.p_actor_name, "Maria Santos");
});

test("Superadmin Edit uses the existing keys and does not create a replacement record", async () => {
  const { recordRoute, calls } = setup({ role: "superadmin" });
  const response = await recordRoute.PATCH(
    request(
      `/api/employees/${employeeNo}/job-history/MGR/2025-01-01`,
      { method: "PATCH", body: { ...validInput, salary: 61000 } },
    ),
    context({ jobcode: "MGR", effdate: "2025-01-01" }),
  );

  assert.equal(response.status, 200);
  assert.equal(calls.rights[0], "hr.job_history_edit");
  assert.equal(calls.rpcs[0].args.p_action, "edit");
  assert.equal(calls.rpcs[0].args.p_source_jobcode, "MGR");
  assert.equal(calls.rpcs[0].args.p_source_effdate, "2025-01-01");
  assert.equal(calls.rpcs[0].args.p_jobcode, "PR2");
});

test("Regular User with Delete Job History permission invokes only soft-delete RPC", async () => {
  const { recordRoute, calls } = setup({
    role: "user",
    grants: ["JOBHISTORY_DELETE"],
  });
  const response = await recordRoute.DELETE(
    request(
      `/api/employees/${employeeNo}/job-history/MGR/2025-01-01`,
      { method: "DELETE" },
    ),
    context({ jobcode: "MGR", effdate: "2025-01-01" }),
  );

  assert.equal(response.status, 200);
  assert.equal(calls.rights[0], "hr.job_history_delete");
  assert.equal(calls.rpcs[0].args.p_action, "delete");
  assert.equal(calls.rpcs[0].args.p_jobcode, null);
  assert.equal(calls.rpcs[0].args.p_effdate, null);
  assert.equal(calls.rpcs[0].args.p_salary, null);
  assert.equal(calls.rpcs[0].args.p_actor_name, "Maria Santos");
});

test("Admin and Superadmin restore using the verified actor RPC and original record keys", async () => {
  for (const role of ["admin", "superadmin"]) {
    const { recordRoute, calls } = setup({ role });
    const response = await recordRoute.PATCH(
      request(`/api/employees/${employeeNo}/job-history/CLK1/2020-01-01`, {
        method: "PATCH",
        body: { action: "restore" },
      }),
      context({ jobcode: "CLK1", effdate: "2020-01-01" }),
    );

    assert.equal(response.status, 200);
    assert.equal(calls.rights[0], "hr.job_history_delete");
    assert.equal(calls.profileLookups, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(calls.rpcs[0])), {
      name: "restore_jobhistory_with_actor",
      args: {
        p_empno: employeeNo,
        p_source_jobcode: "CLK1",
        p_source_effdate: "2020-01-01",
        p_actor_name: "Maria Santos",
      },
    });
  }
});

test("Regular Users cannot restore even with the Job History Delete right", async () => {
  const { recordRoute, calls } = setup({
    role: "user",
    grants: ["JOBHISTORY_DELETE"],
  });
  const response = await recordRoute.PATCH(
    request(`/api/employees/${employeeNo}/job-history/CLK1/2020-01-01`, {
      method: "PATCH",
      body: { action: "restore" },
    }),
    context({ jobcode: "CLK1", effdate: "2020-01-01" }),
  );

  assert.equal(response.status, 403);
  assert.equal(calls.rights[0], "hr.job_history_delete");
  assert.equal(calls.profileLookups, 0);
  assert.equal(calls.rpcs.length, 0);
});

test("Restore rejects duplicate active Employee and Effective Date records", async () => {
  const { recordRoute, calls } = setup({
    role: "admin",
    rpcResult: { data: null, error: { code: "23505" } },
  });
  const response = await recordRoute.PATCH(
    request(`/api/employees/${employeeNo}/job-history/CLK1/2020-01-01`, {
      method: "PATCH",
      body: { action: "restore" },
    }),
    context({ jobcode: "CLK1", effdate: "2020-01-01" }),
  );

  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /already exists.*same employee and effective date/i);
  assert.equal(calls.rpcs[0].name, "restore_jobhistory_with_actor");
});

test("Restore handles missing inactive records and unavailable RPC configuration", async () => {
  const missing = setup({ role: "superadmin", rpcResult: { data: false, error: null } });
  const missingResponse = await missing.recordRoute.PATCH(
    request(`/api/employees/${employeeNo}/job-history/CLK1/2020-01-01`, {
      method: "PATCH",
      body: { action: "restore" },
    }),
    context({ jobcode: "CLK1", effdate: "2020-01-01" }),
  );
  assert.equal(missingResponse.status, 404);

  const unavailable = setup({
    role: "admin",
    rpcResult: { data: null, error: { code: "PGRST202" } },
  });
  const unavailableResponse = await unavailable.recordRoute.PATCH(
    request(`/api/employees/${employeeNo}/job-history/CLK1/2020-01-01`, {
      method: "PATCH",
      body: { action: "restore" },
    }),
    context({ jobcode: "CLK1", effdate: "2020-01-01" }),
  );
  assert.equal(unavailableResponse.status, 503);
});

test("Each mutation right is enforced before profile lookup or RPC access", async () => {
  const deniedCases = [
    ["add", "hr.job_history_add"],
    ["edit", "hr.job_history_edit"],
    ["delete", "hr.job_history_delete"],
  ];

  for (const [action, right] of deniedCases) {
    const setupResult = setup({ role: "user" });
    const response = action === "add"
      ? await setupResult.historyRoute.POST(
        request(`/api/employees/${employeeNo}/job-history`, {
          method: "POST",
          body: validInput,
        }),
        context(),
      )
      : action === "edit"
        ? await setupResult.recordRoute.PATCH(
          request(`/api/employees/${employeeNo}/job-history/MGR/2025-01-01`, {
            method: "PATCH",
            body: validInput,
          }),
          context({ jobcode: "MGR", effdate: "2025-01-01" }),
        )
        : await setupResult.recordRoute.DELETE(
          request(`/api/employees/${employeeNo}/job-history/MGR/2025-01-01`, {
            method: "DELETE",
          }),
          context({ jobcode: "MGR", effdate: "2025-01-01" }),
        );

    assert.equal(response.status, 403);
    assert.equal(setupResult.calls.rights[0], right);
    assert.equal(setupResult.calls.profileLookups, 0);
    assert.equal(setupResult.calls.rpcs.length, 0);
  }
});

test("Mutations reject invalid fields, references, salary, dates, and client actor fields", async () => {
  const invalidInputs = [
    { ...validInput, jobcode: "TOOLONG" },
    { ...validInput, deptcode: "LONG" },
    { ...validInput, effdate: "2025-02-29" },
    { ...validInput, salary: -1 },
    { ...validInput, salary: "1.001" },
    { ...validInput, salary: "100000000.00" },
    { ...validInput, salary: "NaN" },
    { ...validInput, actor_name: "Client Actor" },
    { ...validInput, empno: "E-999" },
  ];
  for (const body of invalidInputs) {
    const { historyRoute, calls } = setup();
    const response = await historyRoute.POST(
      request(`/api/employees/${employeeNo}/job-history`, {
        method: "POST",
        body,
      }),
      context(),
    );
    assert.equal(response.status, 400);
    assert.equal(calls.rpcs.length, 0);
  }

  for (const rpcCode of ["22023", "23503"]) {
    const { historyRoute } = setup({
      rpcResult: { data: null, error: { code: rpcCode } },
    });
    const response = await historyRoute.POST(
      request(`/api/employees/${employeeNo}/job-history`, {
        method: "POST",
        body: validInput,
      }),
      context(),
    );
    assert.equal(response.status, 400);
  }
});

test("Duplicate active Employee and Effective Date is a conflict for Add or Edit", async () => {
  for (const action of ["add", "edit"]) {
    const { historyRoute, recordRoute } = setup({
      rpcResult: { data: null, error: { code: "23505" } },
    });
    const response = action === "add"
      ? await historyRoute.POST(
        request(`/api/employees/${employeeNo}/job-history`, {
          method: "POST",
          body: validInput,
        }),
        context(),
      )
      : await recordRoute.PATCH(
        request(`/api/employees/${employeeNo}/job-history/MGR/2025-01-01`, {
          method: "PATCH",
          body: validInput,
        }),
        context({ jobcode: "MGR", effdate: "2025-01-01" }),
      );
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /effective date/);
  }
});

test("Edit and Delete cannot mutate missing or already soft-deleted records", async () => {
  for (const action of ["edit", "delete"]) {
    const { recordRoute } = setup({ rpcResult: { data: false, error: null } });
    const response = action === "edit"
      ? await recordRoute.PATCH(
        request(`/api/employees/${employeeNo}/job-history/CLK1/2020-01-01`, {
          method: "PATCH",
          body: validInput,
        }),
        context({ jobcode: "CLK1", effdate: "2020-01-01" }),
      )
      : await recordRoute.DELETE(
        request(`/api/employees/${employeeNo}/job-history/CLK1/2020-01-01`, {
          method: "DELETE",
        }),
        context({ jobcode: "CLK1", effdate: "2020-01-01" }),
      );
    assert.equal(response.status, 404);
  }
});

test("RPC errors are surfaced safely and missing RPC configuration is a service error", async () => {
  const unavailable = setup({
    rpcResult: {
      data: null,
      error: { code: "PGRST202", message: "Internal database details" },
    },
  });
  const response = await unavailable.historyRoute.POST(
    request(`/api/employees/${employeeNo}/job-history`, {
      method: "POST",
      body: validInput,
    }),
    context(),
  );
  assert.equal(response.status, 503);
  assert.doesNotMatch(JSON.stringify(await response.json()), /Internal database details/);

  const failed = setup({
    rpcResult: { data: null, error: { code: "XX000" } },
  });
  const failedResponse = await failed.historyRoute.POST(
    request(`/api/employees/${employeeNo}/job-history`, {
      method: "POST",
      body: validInput,
    }),
    context(),
  );
  assert.equal(failedResponse.status, 502);
});

test("Mutation endpoints reject cross-origin requests", async () => {
  const add = setup();
  const addResponse = await add.historyRoute.POST(
    request(`/api/employees/${employeeNo}/job-history`, {
      method: "POST",
      origin: "https://attacker.example",
      body: validInput,
    }),
    context(),
  );
  assert.equal(addResponse.status, 403);
  assert.equal(add.calls.rights.length, 0);

  const deletion = setup();
  const deleteResponse = await deletion.recordRoute.DELETE(
    request(`/api/employees/${employeeNo}/job-history/MGR/2025-01-01`, {
      method: "DELETE",
      origin: "https://attacker.example",
    }),
    context({ jobcode: "MGR", effdate: "2025-01-01" }),
  );
  assert.equal(deleteResponse.status, 403);
  assert.equal(deletion.calls.rpcs.length, 0);
});
