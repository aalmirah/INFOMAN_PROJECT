import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const source = fs.readFileSync(
  fileURLToPath(new URL("../app/api/departments/route.ts", import.meta.url)),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const fixtures = [
  { deptcode: "ACT", deptname: "Engineering", is_deleted: false, stamp: "ADD Alex Admin 2026-12-01 09:00 AM" },
  { deptcode: "BR1", deptname: "Sales", is_deleted: false, stamp: "EDIT Alex Admin 2026-12-02 09:00 AM" },
  { deptcode: "HRD", deptname: "Human Resources", is_deleted: true, stamp: "DELETE Alex Admin 2026-12-03 09:00 AM" },
];

const rightAliases = {
  "hr.department_add": "DEPARTMENT_ADD",
  "hr.department_edit": "DEPARTMENT_EDIT",
  "hr.department_delete": "DEPARTMENT_DELETE",
};

function setup({
  role = "admin",
  grants = Object.values(rightAliases),
  authorized = true,
  deniedStatus = 403,
  profile = { first_name: "Alex", last_name: "Admin" },
  rpcError = null,
} = {}) {
  const rows = fixtures.map((row) => ({ ...row }));
  const calls = { module: null, rights: [], selects: [], searches: [], rpcs: [] };
  const actor = {
    authUserId: "11111111-1111-4111-8111-111111111111",
    role,
    name: "untrusted-email@example.invalid",
  };
  const rights = grants.map((code) => ({ code }));
  const denial = {
    allowed: false,
    status: deniedStatus,
    error: "You do not have permission for this action.",
  };
  const dependencies = {
    "@/lib/auth/rights-authorization": {
      authorizeModule: async (code) => {
        calls.module = code;
        return authorized
          ? { allowed: true, actor, rights }
          : denial;
      },
      authorizeRight: async (code) => {
        calls.rights.push(code);
        return authorized && (grants.includes(code) || grants.includes(rightAliases[code]))
          ? { allowed: true, actor }
          : denial;
      },
      hasGrantedRight: (granted, code) => granted.some((right) =>
        right.code === code || right.code === rightAliases[code],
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
      getSupabaseAdminClient: () => ({
        from(table) {
          if (table === "profiles") {
            const query = {
              select() { return this; },
              eq(column, value) {
                assert.equal(column, "id");
                assert.equal(value, actor.authUserId);
                return this;
              },
              async maybeSingle() {
                return { data: profile, error: null };
              },
            };
            return query;
          }

          assert.equal(table, "department");
          const state = { columns: "", head: false, filters: [], search: "", order: null };
          function filteredRows() {
            let selected = rows.filter((row) =>
              state.filters.every(([column, value]) => row[column] === value),
            );
            if (state.search) {
              const terms = state.search.split(",").map((expression) => {
                const match = /^(deptcode|deptname)\.ilike\.\*(.*)\*$/.exec(expression);
                assert.ok(match, `Unexpected search filter: ${expression}`);
                return { column: match[1], value: match[2].toLowerCase() };
              });
              selected = selected.filter((row) => terms.some(({ column, value }) =>
              (row[column] ?? "").toLowerCase().includes(value),
              ));
            }
            if (state.order) {
              selected = [...selected].sort((a, b) =>
                a[state.order].localeCompare(b[state.order]),
              );
            }
            return selected;
          }
          function execute() {
            if (state.head) {
              return Promise.resolve({ data: null, count: filteredRows().length, error: null });
            }
            const columns = state.columns.split(",").map((column) => column.trim());
            const selected = filteredRows().map((row) =>
              Object.fromEntries(columns.map((column) => [column, row[column]])),
            );
            calls.selects.push(state.columns);
            return Promise.resolve({ data: selected, error: null });
          }
          const query = {
            select(columns, options = {}) {
              state.columns = columns;
              state.head = options.head === true;
              return this;
            },
            eq(column, value) {
              state.filters.push([column, value]);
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
        async rpc(name, args) {
          calls.rpcs.push({ name, args });
          if (rpcError) return { data: null, error: rpcError };

          const action = args.p_action;
          const current = rows.find((row) => row.deptcode === args.p_deptcode);
          const triggerActions = {
            add: "ADD",
            edit: "EDIT",
            delete: "DELETE",
            restore: "RESTORE",
          };
          if (action === "add") {
            if (current) return { data: null, error: { code: "23505" } };
            rows.push({
              deptcode: args.p_deptcode,
              deptname: args.p_deptname,
              is_deleted: false,
              stamp: `${triggerActions[action]} ${args.p_actor_name} 2026-12-07 01:00 PM`,
            });
            return { data: true, error: null };
          }
          if (!current) return { data: false, error: null };
          const expected = action === "restore";
          if (current.is_deleted !== expected) return { data: false, error: null };
          if (action === "edit") current.deptname = args.p_deptname;
          if (action === "delete") current.is_deleted = true;
          if (action === "restore") current.is_deleted = false;
          current.stamp = `${triggerActions[action]} ${args.p_actor_name} 2026-12-07 01:00 PM`;
          return { data: true, error: null };
        },
      }),
    },
  };
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require(name) {
      if (!Object.hasOwn(dependencies, name)) {
        throw new Error(`Unexpected dependency: ${name}`);
      }
      return dependencies[name];
    },
    Response,
    URL,
    console: { error() {} },
  });
  return { route: exports, calls, rows };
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

test("Department GET filters by is_deleted and searches code or name with accurate counts", async () => {
  const { route, calls } = setup();
  for (const [status, codes] of [
    ["active", ["ACT", "BR1"]],
    ["inactive", ["HRD"]],
    ["all", ["ACT", "BR1", "HRD"]],
  ]) {
    const response = await route.GET(request(`/api/departments?status=${status}`));
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(payload.departments.map((row) => row.deptcode), codes);
    assert.deepEqual(payload.statusCounts, { all: 3, active: 2, inactive: 1 });
    assert.equal(calls.module, "HR");
  }

  const codeSearch = await route.GET(request("/api/departments?search=BR1"));
  assert.deepEqual(
    (await codeSearch.json()).departments.map((row) => row.deptcode),
    ["BR1"],
  );
  const nameSearch = await route.GET(request("/api/departments?search=human%20resources"));
  assert.deepEqual(
    (await nameSearch.json()).departments.map((row) => row.deptcode),
    ["HRD"],
  );
  assert.ok(calls.searches.every((expression) =>
    expression.startsWith("deptcode.ilike.") && expression.includes("deptname.ilike."),
  ));
});

test("User list omits Status and Stamp while exposing only permitted row actions", async () => {
  const { route, calls } = setup({
    role: "user",
    grants: ["DEPARTMENT_EDIT", "DEPARTMENT_DELETE"],
  });
  const response = await route.GET(request("/api/departments?status=all"));
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(calls.selects[0], "deptcode, deptname, is_deleted");
  assert.deepEqual(Object.keys(payload.departments[0]), [
    "deptcode",
    "deptname",
    "actions",
  ]);
  assert.equal(Object.hasOwn(payload.departments[0], "is_deleted"), false);
  assert.equal(Object.hasOwn(payload.departments[0], "stamp"), false);
  assert.deepEqual(payload.departments[0].actions, ["edit", "delete"]);
  assert.deepEqual(payload.departments[2].actions, ["restore"]);
  assert.deepEqual(Object.keys(payload.statusCounts), ["all", "active", "inactive"]);

  const superadmin = setup({ role: "superadmin" });
  const adminView = await superadmin.route.GET(request("/api/departments"));
  const adminPayload = await adminView.json();
  assert.equal(adminPayload.permissions.showAdminColumns, true);
  assert.ok(Object.hasOwn(adminPayload.departments[0], "stamp"));
  assert.equal(adminPayload.departments[0].is_deleted, false);
  assert.equal(adminPayload.departments[2].is_deleted, true);
});

test("Department Add accepts 20-character names and rejects invalid limits", async () => {
  const { route, calls, rows } = setup();
  const maximumName = "A".repeat(20);
  const added = await route.POST(request("/api/departments", {
    method: "POST",
    body: { deptcode: "PAY", deptname: maximumName },
  }));
  assert.equal(added.status, 201);
  assert.equal(calls.rpcs[0].name, "mutate_department_with_actor");
  assert.equal(calls.rpcs[0].args.p_deptname, maximumName);
  assert.equal(rows.at(-1).deptname, maximumName);

  const emptyName = await route.POST(request("/api/departments", {
    method: "POST",
    body: { deptcode: "TMP", deptname: " \t " },
  }));
  assert.equal(emptyName.status, 400);
  const overlongName = await route.POST(request("/api/departments", {
    method: "POST",
    body: { deptcode: "TMP", deptname: "A".repeat(21) },
  }));
  assert.equal(overlongName.status, 400);
  const overLimit = await route.POST(request("/api/departments", {
    method: "POST",
    body: { deptcode: "LONG", deptname: "Operations" },
  }));
  assert.equal(overLimit.status, 400);
  const invalidCode = await route.POST(request("/api/departments", {
    method: "POST",
    body: { deptcode: "  ", deptname: "Operations" },
  }));
  assert.equal(invalidCode.status, 400);
  const nulCode = await route.POST(request("/api/departments", {
    method: "POST",
    body: { deptcode: "T\u0000", deptname: "Operations" },
  }));
  assert.equal(nulCode.status, 400);
  assert.equal(calls.rpcs.length, 1);
  const untrustedActor = await route.POST(request("/api/departments", {
    method: "POST",
    body: { deptcode: "TMP", deptname: "Operations", actor_name: "Browser Actor" },
  }));
  assert.equal(untrustedActor.status, 400);
  assert.equal(calls.rpcs.length, 1);
});

test("Duplicate Department Code returns conflict without exposing database errors", async () => {
  const { route } = setup();
  const response = await route.POST(request("/api/departments", {
    method: "POST",
    body: { deptcode: "ACT", deptname: "Duplicate" },
  }));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "A department with that code already exists.",
  });
});

test("Edit, Deactivate, and Restore use the verified profile name for actor-aware mutations", async () => {
  const { route, calls, rows } = setup({
    profile: { first_name: "Maria", last_name: "Santos" },
  });
  const edit = await route.PATCH(request("/api/departments", {
    method: "PATCH",
    body: { action: "edit", deptcode: "ACT", deptname: "Engineering 2" },
  }));
  const deactivate = await route.PATCH(request("/api/departments", {
    method: "PATCH",
    body: { action: "delete", deptcode: "ACT" },
  }));
  const restore = await route.PATCH(request("/api/departments", {
    method: "PATCH",
    body: { action: "restore", deptcode: "ACT" },
  }));

  assert.deepEqual([edit.status, deactivate.status, restore.status], [200, 200, 200]);
  assert.deepEqual(calls.rpcs.map(({ args }) => args.p_action), [
    "edit",
    "delete",
    "restore",
  ]);
  assert.ok(calls.rpcs.every(({ args }) => args.p_actor_name === "Maria Santos"));
  assert.equal(calls.rpcs.every(({ args }) =>
    !Object.hasOwn(args, "actor") && !Object.hasOwn(args, "name"),
  ), true);
  assert.equal(rows[0].deptname, "Engineering 2");
  assert.equal(rows[0].is_deleted, false);
  assert.match(rows[0].stamp, /^RESTORE Maria Santos \d{4}-\d{2}-\d{2} \d{2}:\d{2} [AP]M$/);
});

test("Department actions enforce rights, same-origin protection, status and action validation", async () => {
  const denied = setup({ grants: [] });
  const addDenied = await denied.route.POST(request("/api/departments", {
    method: "POST",
    body: { deptcode: "TMP", deptname: "Operations" },
  }));
  assert.equal(addDenied.status, 403);
  assert.equal(denied.calls.rights[0], "hr.department_add");

  for (const [action, right] of [
    ["edit", "hr.department_edit"],
    ["delete", "hr.department_delete"],
    ["restore", "hr.department_delete"],
  ]) {
    const deniedAction = setup({ grants: [] });
    const response = await deniedAction.route.PATCH(request("/api/departments", {
      method: "PATCH",
      body: action === "edit"
        ? { action, deptcode: "ACT", deptname: "Changed" }
        : { action, deptcode: "ACT" },
    }));
    assert.equal(response.status, 403);
    assert.equal(deniedAction.calls.rights[0], right);
    assert.equal(deniedAction.calls.rpcs.length, 0);
  }

  const noOrigin = setup();
  const originDenied = await noOrigin.route.PATCH(request("/api/departments", {
    method: "PATCH",
    origin: "https://attacker.example",
    body: { action: "edit", deptcode: "ACT", deptname: "Changed" },
  }));
  assert.equal(originDenied.status, 403);
  assert.equal(noOrigin.calls.rpcs.length, 0);

  const invalid = setup();
  assert.equal(
    (await invalid.route.GET(request("/api/departments?status=archived"))).status,
    400,
  );
  const unsupported = await invalid.route.PATCH(request("/api/departments", {
    method: "PATCH",
    body: { action: "purge", deptcode: "ACT" },
  }));
  assert.equal(unsupported.status, 400);
  const emptyEdit = await invalid.route.PATCH(request("/api/departments", {
    method: "PATCH",
    body: { action: "edit", deptcode: "ACT", deptname: "  " },
  }));
  assert.equal(emptyEdit.status, 400);
  const overlongEdit = await invalid.route.PATCH(request("/api/departments", {
    method: "PATCH",
    body: { action: "edit", deptcode: "ACT", deptname: "A".repeat(21) },
  }));
  assert.equal(overlongEdit.status, 400);
});

test("Existing Department child trigger restriction returns a safe conflict", async () => {
  const { route } = setup({
    rpcError: {
      code: "P0001",
      message: "Internal trigger detail and child count",
    },
  });
  const response = await route.PATCH(request("/api/departments", {
    method: "PATCH",
    body: { action: "delete", deptcode: "ACT" },
  }));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "This department cannot be deactivated while active Job History records exist.",
  });
});

test("Department migration preflights legacy columns and triggers without replacing them", () => {
  const hopeMigration = fs.readFileSync(
    fileURLToPath(new URL("../db/migrations/hope/010_department_actor_mutations.sql", import.meta.url)),
    "utf8",
  );
  const supabaseMigration = fs.readFileSync(
    fileURLToPath(new URL("../supabase/migration/dev09_department_actor_mutations.sql", import.meta.url)),
    "utf8",
  );
  const withoutTransactionWrapper = (sql) =>
    sql.replace(/^BEGIN;\s*/, "").replace(/\s*COMMIT;\s*$/, "").trim();
  assert.equal(
    withoutTransactionWrapper(supabaseMigration),
    withoutTransactionWrapper(hopeMigration),
  );
  for (const migration of [hopeMigration, supabaseMigration]) {
    assert.match(migration, /deptcode.*character varying.*3/);
    assert.match(migration, /deptname.*character varying.*20/);
    assert.match(migration, /is_deleted.*boolean/);
    assert.match(migration, /stamp.*character varying.*60/);
    assert.match(migration, /department_aiu_audit/);
    assert.match(migration, /department_bd_block/);
    assert.match(migration, /department_biu_stamp/);
    assert.match(migration, /department_bt_block/);
    assert.match(migration, /department_bu_check/);
    assert.match(migration, /set_config\('app\.username', v_actor_name, true\)/);
    assert.match(migration, /is_deleted = \(v_action = 'delete'\)/);
    assert.match(migration, /is_deleted = \(v_action = 'restore'\)/);
    assert.match(migration, /REVOKE ALL ON FUNCTION public\.mutate_department_with_actor/);
    assert.doesNotMatch(migration, /ALTER\s+TABLE\s+public\.department/i);
    assert.doesNotMatch(migration, /CREATE\s+TRIGGER|DROP\s+TRIGGER/i);
    assert.doesNotMatch(migration, /INSERT\s+INTO\s+public\.audit_log/i);
    assert.doesNotMatch(migration, /SET\s+stamp\s*=/i);
    for (const role of ["anon", "authenticated"]) {
      assert.ok(migration.includes(
        `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.department FROM ${role}`,
      ));
      assert.ok(migration.includes(
        `REVOKE INSERT (deptcode, deptname, is_deleted, stamp), UPDATE (deptcode, deptname, is_deleted, stamp) ON TABLE public.department FROM ${role}`,
      ));
    }
    assert.match(
      migration,
      /REVOKE INSERT, UPDATE ON TABLE public\.department FROM service_role/,
    );
    assert.match(
      migration,
      /REVOKE INSERT \(deptcode, deptname, is_deleted, stamp\), UPDATE \(deptcode, deptname, is_deleted, stamp\) ON TABLE public\.department FROM service_role/,
    );
    assert.match(migration, /GRANT SELECT ON TABLE public\.department TO service_role/);
    assert.match(
      migration,
      /GRANT INSERT \(deptcode, deptname, is_deleted\) ON TABLE public\.department TO service_role/,
    );
    assert.match(
      migration,
      /GRANT UPDATE \(deptname, is_deleted\) ON TABLE public\.department TO service_role/,
    );
    assert.match(
      migration,
      /REVOKE DELETE, TRUNCATE ON TABLE public\.department FROM service_role/,
    );
    assert.match(migration, /GRANT INSERT ON TABLE public\.audit_log TO service_role/);
    assert.match(
      migration,
      /GRANT EXECUTE ON FUNCTION public\.mutate_department_with_actor\(text, text, text, text\) TO service_role/,
    );
  }

  const databaseSchema = fs.readFileSync(
    fileURLToPath(new URL("../database/schema.sql", import.meta.url)),
    "utf8",
  );
  assert.match(databaseSchema, /CREATE OR REPLACE FUNCTION audit_user\(\)/);
  assert.match(databaseSchema, /CREATE OR REPLACE FUNCTION audit_stamp\(p_action TEXT\)/);
  assert.match(databaseSchema, /AT TIME ZONE 'Asia\/Manila'/);
  assert.match(databaseSchema, /WHEN 'department' THEN[\s\S]*FROM jobhistory[\s\S]*AND NOT is_deleted/);
  assert.match(databaseSchema, /'department',\s+'deptcode'/);
});
