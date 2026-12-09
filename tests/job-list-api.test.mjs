import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const source = fs.readFileSync(
  fileURLToPath(new URL("../app/api/jobs/route.ts", import.meta.url)),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const fixtures = [
  { jobcode: "ENG1", jobdesc: "Engineer", is_deleted: false, stamp: "ADD Alex Admin 2026-12-01 09:00 AM" },
  { jobcode: "SAL1", jobdesc: "Sales Manager", is_deleted: false, stamp: "EDIT Alex Admin 2026-12-02 09:00 AM" },
  { jobcode: "OLD1", jobdesc: "Old Clerk", is_deleted: true, stamp: "DELETE Alex Admin 2026-12-03 09:00 AM" },
];

const rightAliases = {
  "hr.job_add": "JOB_ADD",
  "hr.job_edit": "JOB_EDIT",
  "hr.job_delete": "JOB_DELETE",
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
        return authorized ? { allowed: true, actor, rights } : denial;
      },
      authorizeRight: async (code) => {
        calls.rights.push(code);
        return authorized &&
          (grants.includes(code) || grants.includes(rightAliases[code]))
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
            return {
              select() { return this; },
              eq(column, value) {
                assert.equal(column, "id");
                assert.equal(value, actor.authUserId);
                return this;
              },
              async maybeSingle() { return { data: profile, error: null }; },
            };
          }

          assert.equal(table, "job");
          const state = { columns: "", head: false, filters: [], search: "", order: null };
          function filteredRows() {
            let selected = rows.filter((row) =>
              state.filters.every(([column, value]) => row[column] === value),
            );
            if (state.search) {
              const terms = state.search.split(",").map((expression) => {
                const match = /^(jobcode|jobdesc)\.ilike\.\*(.*)\*$/.exec(expression);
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
              return Promise.resolve({
                data: null,
                count: filteredRows().length,
                error: null,
              });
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

          const row = rows.find((item) => item.jobcode === args.p_jobcode);
          const actions = {
            add: "ADD",
            edit: "EDIT",
            delete: "DELETE",
            restore: "RESTORE",
          };
          if (args.p_action === "add") {
            if (row) return { data: null, error: { code: "23505" } };
            rows.push({
              jobcode: args.p_jobcode,
              jobdesc: args.p_jobdesc,
              is_deleted: false,
              stamp: `${actions.add} ${args.p_actor_name} 2026-12-07 01:00 PM`,
            });
            return { data: true, error: null };
          }
          if (!row) return { data: false, error: null };
          if (
            (args.p_action === "restore" && !row.is_deleted) ||
            (args.p_action !== "restore" && row.is_deleted)
          ) {
            return { data: false, error: null };
          }
          if (args.p_action === "edit") row.jobdesc = args.p_jobdesc;
          if (args.p_action === "delete") row.is_deleted = true;
          if (args.p_action === "restore") row.is_deleted = false;
          row.stamp = `${actions[args.p_action]} ${args.p_actor_name} 2026-12-07 01:00 PM`;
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

test("Job GET filters by is_deleted and searches code or description with accurate counts", async () => {
  const { route, calls } = setup();
  for (const [status, codes] of [
    ["active", ["ENG1", "SAL1"]],
    ["inactive", ["OLD1"]],
    ["all", ["ENG1", "OLD1", "SAL1"]],
  ]) {
    const response = await route.GET(request(`/api/jobs?status=${status}`));
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(payload.jobs.map((job) => job.jobcode), codes);
    assert.deepEqual(payload.statusCounts, { all: 3, active: 2, inactive: 1 });
    assert.equal(calls.module, "HR");
  }

  const codeSearch = await route.GET(request("/api/jobs?search=SAL1"));
  assert.deepEqual((await codeSearch.json()).jobs.map((job) => job.jobcode), ["SAL1"]);
  const descriptionSearch = await route.GET(request("/api/jobs?search=Sales%20Manager"));
  assert.deepEqual((await descriptionSearch.json()).jobs.map((job) => job.jobcode), ["SAL1"]);
  assert.ok(calls.searches.every((expression) =>
    expression.startsWith("jobcode.ilike.") && expression.includes("jobdesc.ilike."),
  ));
});

test("User list is active-only and omits status, stamp, and inactive counts", async () => {
  const { route, calls } = setup({ role: "user", grants: ["JOB_EDIT", "JOB_DELETE"] });
  const response = await route.GET(request("/api/jobs?status=all"));
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.status, "active");
  assert.deepEqual(payload.jobs.map((job) => job.jobcode), ["ENG1", "SAL1"]);
  assert.equal(calls.selects[0], "jobcode, jobdesc, is_deleted");
  assert.deepEqual(Object.keys(payload.jobs[0]), ["jobcode", "jobdesc", "actions"]);
  assert.deepEqual(payload.statusCounts, null);
});

test("Job Add validates limits, rejects client actor fields, and uses the verified profile", async () => {
  const { route, calls, rows } = setup({
    profile: { first_name: "Maria", last_name: "Santos" },
  });
  const maximumDescription = "A".repeat(20);
  const added = await route.POST(request("/api/jobs", {
    method: "POST",
    body: { jobcode: "QA01", jobdesc: maximumDescription },
  }));
  assert.equal(added.status, 201);
  assert.equal(calls.rpcs[0].name, "mutate_job_with_actor");
  assert.equal(calls.rpcs[0].args.p_actor_name, "Maria Santos");
  assert.equal(calls.rpcs[0].args.p_jobdesc, maximumDescription);
  assert.equal(rows.at(-1).jobcode, "QA01");

  for (const body of [
    { jobcode: "LONG1", jobdesc: "Operations" },
    { jobcode: "TMP1", jobdesc: "A".repeat(21) },
    { jobcode: "TMP1", jobdesc: "  " },
    { jobcode: "TMP\u0000", jobdesc: "Operations" },
    { jobcode: "TMP1", jobdesc: "Operations", actor_name: "Browser Actor" },
  ]) {
    assert.equal((await route.POST(request("/api/jobs", {
      method: "POST",
      body,
    }))).status, 400);
  }
  assert.equal(calls.rpcs.length, 1);
});

test("Duplicate Job Code returns conflict without exposing database errors", async () => {
  const { route } = setup();
  const response = await route.POST(request("/api/jobs", {
    method: "POST",
    body: { jobcode: "ENG1", jobdesc: "Duplicate" },
  }));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "A job with that code already exists.",
  });
});

test("Edit, Delete, and Restore use actor-aware Job mutations", async () => {
  const { route, calls, rows } = setup({
    profile: { first_name: "Maria", last_name: "Santos" },
  });
  const edit = await route.PATCH(request("/api/jobs", {
    method: "PATCH",
    body: { action: "edit", jobcode: "ENG1", jobdesc: "Senior Engineer" },
  }));
  const deleteJob = await route.PATCH(request("/api/jobs", {
    method: "PATCH",
    body: { action: "delete", jobcode: "ENG1" },
  }));
  const restore = await route.PATCH(request("/api/jobs", {
    method: "PATCH",
    body: { action: "restore", jobcode: "ENG1" },
  }));

  assert.deepEqual([edit.status, deleteJob.status, restore.status], [200, 200, 200]);
  assert.deepEqual(calls.rpcs.map(({ args }) => args.p_action), [
    "edit",
    "delete",
    "restore",
  ]);
  assert.ok(calls.rpcs.every(({ args }) => args.p_actor_name === "Maria Santos"));
  assert.equal(rows[0].jobdesc, "Senior Engineer");
  assert.equal(rows[0].is_deleted, false);
});

test("Job mutations enforce rights, same-origin protection, and input validation", async () => {
  const noAddRight = setup({ grants: [] });
  const denied = await noAddRight.route.POST(request("/api/jobs", {
    method: "POST",
    body: { jobcode: "TMP1", jobdesc: "Operations" },
  }));
  assert.equal(denied.status, 403);
  assert.deepEqual(noAddRight.calls.rights, ["hr.job_add"]);
  assert.equal(noAddRight.calls.rpcs.length, 0);

  for (const [action, right] of [
    ["edit", "hr.job_edit"],
    ["delete", "hr.job_delete"],
    ["restore", "hr.job_delete"],
  ]) {
    const noRight = setup({ grants: [] });
    const response = await noRight.route.PATCH(request("/api/jobs", {
      method: "PATCH",
      body: action === "edit"
        ? { action, jobcode: "ENG1", jobdesc: "Changed" }
        : { action, jobcode: "ENG1" },
    }));
    assert.equal(response.status, 403);
    assert.deepEqual(noRight.calls.rights, [right]);
    assert.equal(noRight.calls.rpcs.length, 0);
  }

  const wrongOrigin = setup();
  const originDenied = await wrongOrigin.route.PATCH(request("/api/jobs", {
    method: "PATCH",
    origin: "https://attacker.example",
    body: { action: "edit", jobcode: "ENG1", jobdesc: "Changed" },
  }));
  assert.equal(originDenied.status, 403);
  assert.equal(wrongOrigin.calls.rpcs.length, 0);

  const invalid = setup();
  assert.equal((await invalid.route.GET(request("/api/jobs?status=unknown"))).status, 400);
  assert.equal((await invalid.route.PATCH(request("/api/jobs", {
    method: "PATCH",
    body: { action: "purge", jobcode: "ENG1" },
  }))).status, 400);
  assert.equal((await invalid.route.PATCH(request("/api/jobs", {
    method: "PATCH",
    body: { action: "edit", jobcode: "ENG1", jobdesc: "A".repeat(21) },
  }))).status, 400);
});

test("Active Job History restriction returns a safe Delete conflict", async () => {
  const { route } = setup({
    rpcError: {
      code: "P0001",
      message: "Internal trigger detail and child count",
    },
  });
  const response = await route.PATCH(request("/api/jobs", {
    method: "PATCH",
    body: { action: "delete", jobcode: "ENG1" },
  }));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "This job cannot be deleted while active Job History records exist.",
  });
});

test("Job migration preflights existing schema and triggers without changing them", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL("../supabase/migration/dev10_job_actor_mutations.sql", import.meta.url)),
    "utf8",
  );
  assert.match(migration, /jobcode.*character varying.*4/);
  assert.match(migration, /jobdesc.*character varying.*20/);
  assert.match(migration, /is_deleted.*boolean/);
  assert.match(migration, /stamp.*character varying.*60/);
  assert.match(migration, /PRIMARY KEY \(jobcode\)/);
  assert.match(migration, /FOREIGN KEY \(jobcode\) REFERENCES job\(jobcode\)/);
  assert.match(migration, /job_aiu_audit/);
  assert.match(migration, /job_bd_block/);
  assert.match(migration, /job_biu_stamp/);
  assert.match(migration, /job_bt_block/);
  assert.match(migration, /job_bu_check/);
  assert.match(migration, /set_config\('app\.username', v_actor_name, true\)/);
  assert.match(migration, /is_deleted = \(v_action = 'delete'\)/);
  assert.match(migration, /is_deleted = \(v_action = 'restore'\)/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.mutate_job_with_actor/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.mutate_job_with_actor/);
  assert.doesNotMatch(migration, /CREATE\s+TRIGGER|DROP\s+TRIGGER/i);
  assert.doesNotMatch(migration, /ALTER\s+TABLE\s+public\.job/i);
  assert.doesNotMatch(migration, /INSERT\s+INTO\s+public\.audit_log/i);
  assert.doesNotMatch(migration, /SET\s+stamp\s*=/i);
  assert.doesNotMatch(migration, /public\.jobhistory\s+(?:INSERT|UPDATE|DELETE)/i);
});
