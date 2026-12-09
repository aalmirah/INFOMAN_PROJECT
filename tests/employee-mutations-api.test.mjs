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

const employeeFields = {
  firstname: "Alex",
  lastname: "Rivera",
  gender: "F",
  birthdate: "1998-02-28",
  hiredate: "2024-01-15",
  sepdate: "",
};

function setup({ authorized = true, rpcResult = { data: true, error: null } } = {}) {
  const calls = {
    right: null,
    profileLookups: 0,
    rpc: null,
  };
  const supabase = {
    from(table) {
      assert.equal(table, "profiles");
      calls.profileLookups += 1;
      return {
        select(columns) {
          assert.equal(columns, "first_name, last_name");
          return this;
        },
        eq(column, value) {
          assert.equal(column, "id");
          assert.equal(value, "auth-user-1");
          return this;
        },
        async maybeSingle() {
          return {
            data: { first_name: "Maria", last_name: "Santos" },
            error: null,
          };
        },
      };
    },
    async rpc(name, args) {
      calls.rpc = { name, args };
      return rpcResult;
    },
  };
  const employeeValidation = compile(
    read("../lib/human-resources/employee-validation.ts"),
    () => {
      throw new Error("Unexpected employee validation dependency.");
    },
  );
  const mutationAuthorization = compile(
    read("../lib/human-resources/employee-mutation-authorization.ts"),
    (name) => {
      if (name === "server-only") return {};
      if (name === "@/lib/auth/rights-authorization") {
        return {
          authorizeRight: async (right) => {
            calls.right = right;
            return authorized
              ? { allowed: true, actor: { authUserId: "auth-user-1" } }
              : {
                allowed: false,
                status: 403,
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
      authorizeModule: async () => ({
        allowed: true,
        actor: { role: "admin" },
        rights: [],
      }),
      hasGrantedRight: () => false,
    },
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
    "@/lib/human-resources/employee-validation": employeeValidation,
    "@/lib/human-resources/employee-mutation-authorization": mutationAuthorization,
  };
  const loadRoute = (relativePath) => compile(
    read(relativePath),
    (name) => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      throw new Error(`Unexpected route dependency: ${name}`);
    },
    { Response, URL, console },
  );
  return {
    calls,
    route: loadRoute("../app/api/employees/route.ts"),
    editRoute: loadRoute("../app/api/employees/[empno]/route.ts"),
  };
}

function request(path, method, body, origin = "http://localhost") {
  return new Request(`http://localhost${path}`, {
    method,
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

test("Employee creation uses Add Employee authorization and the trusted profile name", async () => {
  const { route, calls } = setup();
  const response = await route.POST(request("/api/employees", "POST", {
    empno: "E-005",
    ...employeeFields,
  }));
  assert.equal(response.status, 201);
  assert.equal(calls.right, "hr.employee_add");
  assert.equal(calls.profileLookups, 1);
  assert.equal(calls.rpc.name, "mutate_employee_with_actor");
  assert.deepEqual(JSON.parse(JSON.stringify(calls.rpc.args)), {
    p_action: "add",
    p_empno: "E-005",
    p_lastname: "Rivera",
    p_firstname: "Alex",
    p_gender: "F",
    p_birthdate: "1998-02-28",
    p_hiredate: "2024-01-15",
    p_sepdate: null,
    p_actor_name: "Maria Santos",
  });
});

test("Employee creation rejects invalid fields and client-managed audit or status values", async () => {
  const invalidCases = [
    { empno: "E-005", ...employeeFields, firstname: "" },
    { empno: "E-005", ...employeeFields, gender: "X" },
    { empno: "E-005", ...employeeFields, birthdate: "2023-02-29" },
    { empno: "E-005", ...employeeFields, birthdate: "2024-01-15" },
    { empno: "E-005", ...employeeFields, sepdate: "2023-12-31" },
    { empno: "E-005", ...employeeFields, stamp: "CREATED Client" },
    { empno: "E-005", ...employeeFields, actor_id: "attacker" },
    { empno: "E-005", ...employeeFields, is_deleted: true },
  ];

  for (const body of invalidCases) {
    const { route, calls } = setup();
    const response = await route.POST(request("/api/employees", "POST", body));
    assert.equal(response.status, 400);
    assert.equal(calls.rpc, null);
  }
});

test("Duplicate employee numbers are reported as conflicts", async () => {
  const { route, calls } = setup({
    rpcResult: { data: null, error: { code: "23505" } },
  });
  const response = await route.POST(request("/api/employees", "POST", {
    empno: "E-005",
    ...employeeFields,
  }));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /already exists/);
  assert.equal(calls.rpc.args.p_action, "add");
});

test("Employee mutations report an unapplied actor-mutation database dependency", async () => {
  const { route } = setup({
    rpcResult: { data: null, error: { code: "PGRST202" } },
  });
  const response = await route.POST(request("/api/employees", "POST", {
    empno: "E-005",
    ...employeeFields,
  }));
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /not configured/);
});

test("Employee creation is denied without the Add Employee right or same-origin request", async () => {
  const denied = setup({ authorized: false });
  const deniedResponse = await denied.route.POST(request(
    "/api/employees",
    "POST",
    { empno: "E-005", ...employeeFields },
  ));
  assert.equal(deniedResponse.status, 403);
  assert.equal(denied.calls.right, "hr.employee_add");
  assert.equal(denied.calls.profileLookups, 0);
  assert.equal(denied.calls.rpc, null);

  const crossOrigin = setup();
  const crossOriginResponse = await crossOrigin.route.POST(request(
    "/api/employees",
    "POST",
    { empno: "E-005", ...employeeFields },
    "https://attacker.example",
  ));
  assert.equal(crossOriginResponse.status, 403);
  assert.equal(crossOrigin.calls.right, null);
});

test("Employee editing uses the path identifier and Edit Employee authorization", async () => {
  const { editRoute, calls } = setup();
  const response = await editRoute.PATCH(
    request("/api/employees/E-001", "PATCH", employeeFields),
    { params: Promise.resolve({ empno: "E-001" }) },
  );
  assert.equal(response.status, 200);
  assert.equal(calls.right, "hr.employee_edit");
  assert.deepEqual(JSON.parse(JSON.stringify(calls.rpc.args)), {
    p_action: "edit",
    p_empno: "E-001",
    p_lastname: "Rivera",
    p_firstname: "Alex",
    p_gender: "F",
    p_birthdate: "1998-02-28",
    p_hiredate: "2024-01-15",
    p_sepdate: null,
    p_actor_name: "Maria Santos",
  });
});

test("Employee editing rejects identifier and system-field tampering and unauthorized API calls", async () => {
  const tampered = setup();
  const tamperedResponse = await tampered.editRoute.PATCH(
    request("/api/employees/E-001", "PATCH", {
      ...employeeFields,
      empno: "E-002",
      stamp: "EDITED Client",
      actor_name: "Client Name",
      is_deleted: true,
    }),
    { params: Promise.resolve({ empno: "E-001" }) },
  );
  assert.equal(tamperedResponse.status, 400);
  assert.equal(tampered.calls.rpc, null);

  const denied = setup({ authorized: false });
  const deniedResponse = await denied.editRoute.PATCH(
    request("/api/employees/E-001", "PATCH", employeeFields),
    { params: Promise.resolve({ empno: "E-001" }) },
  );
  assert.equal(deniedResponse.status, 403);
  assert.equal(denied.calls.right, "hr.employee_edit");
  assert.equal(denied.calls.rpc, null);
});

test("Employee editing reports missing or inactive records", async () => {
  const { editRoute } = setup({ rpcResult: { data: false, error: null } });
  const response = await editRoute.PATCH(
    request("/api/employees/E-001", "PATCH", employeeFields),
    { params: Promise.resolve({ empno: "E-001" }) },
  );
  assert.equal(response.status, 404);
});

test("Employee delete and restore use Delete Employee authorization and the actor RPC", async () => {
  for (const action of ["delete", "restore"]) {
    const { editRoute, calls } = setup();
    const response = await editRoute.PATCH(
      request(`/api/employees/E-001`, "PATCH", { action }),
      { params: Promise.resolve({ empno: "E-001" }) },
    );
    assert.equal(response.status, 200);
    assert.equal(calls.right, "hr.employee_delete");
    assert.equal(calls.rpc.name, "mutate_employee_with_actor");
    assert.equal(calls.rpc.args.p_action, action);
    assert.equal(calls.rpc.args.p_empno, "E-001");
    assert.equal(calls.rpc.args.p_actor_name, "Maria Santos");
    assert.equal(calls.rpc.args.p_lastname, null);
    assert.equal(calls.rpc.args.p_sepdate, null);
  }
});

test("Employee delete and restore reject unauthorized and invalid direct requests", async () => {
  for (const action of ["delete", "restore"]) {
    const denied = setup({ authorized: false });
    const response = await denied.editRoute.PATCH(
      request("/api/employees/E-001", "PATCH", { action }),
      { params: Promise.resolve({ empno: "E-001" }) },
    );
    assert.equal(response.status, 403);
    assert.equal(denied.calls.right, "hr.employee_delete");
    assert.equal(denied.calls.rpc, null);
  }

  const extraFields = setup();
  const extraFieldsResponse = await extraFields.editRoute.PATCH(
    request("/api/employees/E-001", "PATCH", {
      action: "delete",
      is_deleted: false,
    }),
    { params: Promise.resolve({ empno: "E-001" }) },
  );
  assert.equal(extraFieldsResponse.status, 400);
  assert.equal(extraFields.calls.rpc, null);
});

test("Separation date changes use Edit Employee authorization and mutate only the date", async () => {
  const { editRoute, calls } = setup();
  const response = await editRoute.PATCH(
    request("/api/employees/E-001", "PATCH", {
      action: "sepdate",
      sepdate: "2025-01-15",
    }),
    { params: Promise.resolve({ empno: "E-001" }) },
  );
  assert.equal(response.status, 200);
  assert.equal(calls.right, "hr.employee_edit");
  assert.equal(calls.rpc.args.p_action, "sepdate");
  assert.equal(calls.rpc.args.p_sepdate, "2025-01-15");
  assert.equal(calls.rpc.args.p_lastname, null);

  const clearDate = setup();
  const clearResponse = await clearDate.editRoute.PATCH(
    request("/api/employees/E-001", "PATCH", {
      action: "sepdate",
      sepdate: null,
    }),
    { params: Promise.resolve({ empno: "E-001" }) },
  );
  assert.equal(clearResponse.status, 200);
  assert.equal(clearDate.calls.rpc.args.p_action, "sepdate");
  assert.equal(clearDate.calls.rpc.args.p_sepdate, null);
});

test("Separation date endpoint validates dates server-side and leaves hire-date comparison to the RPC", async () => {
  const invalid = setup();
  const invalidResponse = await invalid.editRoute.PATCH(
    request("/api/employees/E-001", "PATCH", {
      action: "sepdate",
      sepdate: "2025-02-29",
    }),
    { params: Promise.resolve({ empno: "E-001" }) },
  );
  assert.equal(invalidResponse.status, 400);
  assert.equal(invalid.calls.rpc, null);

  const beforeHireDate = setup({
    rpcResult: { data: null, error: { code: "22023" } },
  });
  const beforeHireDateResponse = await beforeHireDate.editRoute.PATCH(
    request("/api/employees/E-001", "PATCH", {
      action: "sepdate",
      sepdate: "2023-12-31",
    }),
    { params: Promise.resolve({ empno: "E-001" }) },
  );
  assert.equal(beforeHireDateResponse.status, 400);
  assert.match((await beforeHireDateResponse.json()).error, /earlier than Hire Date/);
});
