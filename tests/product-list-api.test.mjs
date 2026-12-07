import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const source = fs.readFileSync(
  fileURLToPath(new URL("../app/api/products/route.ts", import.meta.url)),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const products = [
  { prodcode: "PC0001", description: "CyberpowerPC Gamer", unit: "ea", is_deleted: false, stamp: "ADD system 2026-11-30" },
  { prodcode: "AK0001", description: "HP Pavilion DV6000", unit: "pc", is_deleted: false, stamp: "EDIT admin 2026-11-30" },
  { prodcode: "OLD001", description: "Deleted product", unit: "ea", is_deleted: true, stamp: "DELETE admin 2026-11-30" },
];
const prices = [
  { prodcode: "PC0001", effdate: "2999-01-01", unitprice: "1", is_deleted: false },
  { prodcode: "PC0001", effdate: "2998-01-01", unitprice: "2", is_deleted: true },
  { prodcode: "PC0001", effdate: "2010-07-12", unitprice: "454.54", is_deleted: false },
  { prodcode: "PC0001", effdate: "2010-05-15", unitprice: "499.99", is_deleted: false },
  { prodcode: "AK0001", effdate: "2010-05-15", unitprice: "12", is_deleted: false },
  { prodcode: "OLD001", effdate: "2999-01-01", unitprice: "1", is_deleted: false },
  { prodcode: "OLD001", effdate: "2010-05-15", unitprice: "2", is_deleted: true },
];
const salesDetails = [
  { transno: "TR0001", prodcode: "PC0001", qty: 2, unitprice: "454.54" },
  { transno: "TR0002", prodcode: "AK0001", qty: 1, unitprice: "12" },
];

function philippineDate(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function setup({
  role = "user",
  authorized = true,
  queryError = false,
  grantedRights = [],
  actorName = "Verified User",
  priceHistory = prices,
} = {}) {
  const rows = products.map((product) => ({ ...product }));
  const priceRows = priceHistory.map((price) => ({ ...price }));
  const salesDetailRows = salesDetails.map((detail) => ({ ...detail }));
  const calls = {
    table: null,
    columns: null,
    filters: [],
    lteFilters: [],
    search: null,
    productCodes: null,
    tables: [],
    orders: [],
    authorizedRights: [],
    rpcs: [],
  };
  const actor = { role, name: actorName };
  const rights = grantedRights.map((code) => ({ code }));
  const authorization = authorized
    ? { allowed: true, actor, rights }
    : { allowed: false, status: 403, error: "You do not have permission for this module." };

  function from(table) {
    calls.tables.push(table);
    if (table !== "pricehist") calls.table = table;
    const state = {
      columns: null,
      filters: [],
      lteFilters: [],
      search: null,
      codes: null,
      limit: null,
      head: false,
      orders: [],
    };
    function execute() {
      if (queryError) return Promise.resolve({ data: null, count: null, error: { code: "test-error" } });
      if (table === "pricehist") {
        let selectedRows = priceRows.filter((row) => !state.codes || state.codes.includes(row.prodcode));
        selectedRows = selectedRows.filter((row) =>
          state.filters.every(([column, value]) => row[column] === value) &&
          state.lteFilters.every(([column, value]) => row[column] <= value),
        );
        for (const order of [...state.orders].reverse()) {
          selectedRows = [...selectedRows].sort((left, right) => {
            const comparison = String(left[order.column]).localeCompare(String(right[order.column]));
            return order.ascending ? comparison : -comparison;
          });
        }
        if (state.limit === 0) selectedRows = [];
        return Promise.resolve({ data: selectedRows, count: null, error: null });
      }
      let selectedRows = rows.map((row) => ({ ...row }));
      if (table === "v_active_products") selectedRows = selectedRows.filter((row) => !row.is_deleted);
      selectedRows = selectedRows.filter((row) => state.filters.every(([column, value]) => row[column] === value));
      if (state.search) {
        const terms = state.search.split(",").map((part) => {
          const match = /^(prodcode|description)\.ilike\.\*(.*)\*$/.exec(part);
          assert.ok(match);
          return match[2].toLowerCase();
        });
        selectedRows = selectedRows.filter((row) =>
          terms.some((term) =>
            row.prodcode.toLowerCase().includes(term) ||
            (row.description ?? "").toLowerCase().includes(term),
          ),
        );
      }
      if (state.head) {
        return Promise.resolve({ data: null, count: selectedRows.length, error: null });
      }
      const selected = state.columns.split(",").map((column) => column.trim());
      return Promise.resolve({
        data: selectedRows.map((row) => Object.fromEntries(selected.map((column) => [column, row[column]]))),
        count: null,
        error: null,
      });
    }
    const query = {
      select(columns, options = {}) {
        state.columns = columns;
        state.head = options.head === true;
        if (!state.head) calls.columns = columns;
        return this;
      },
      eq(column, value) { state.filters.push([column, value]); calls.filters.push([column, value]); return this; },
      lte(column, value) {
        state.lteFilters.push([column, value]);
        calls.lteFilters.push([column, value]);
        return this;
      },
      or(expression) { state.search = expression; calls.search = expression; return this; },
      in(column, values) { assert.equal(column, "prodcode"); state.codes = values; calls.productCodes = values; return this; },
      order(column, options) {
        const order = { column, ...options };
        state.orders.push(order);
        calls.orders.push({ table, ...order });
        return this;
      },
      limit(value) { state.limit = value; return this; },
      then(resolve, reject) { return execute().then(resolve, reject); },
    };
    return query;
  }

  async function rpc(name, args) {
    calls.rpcs.push({ name, args });
    if (name !== "mutate_product_with_actor") {
      return { data: null, error: { code: "unexpected-rpc" } };
    }
    if (args.p_action === "add") {
      if (rows.some((row) => row.prodcode === args.p_prodcode)) {
        return { data: null, error: { code: "23505" } };
      }
      rows.push({
        prodcode: args.p_prodcode,
        description: args.p_description,
        unit: args.p_unit,
        is_deleted: false,
        stamp: `ADD ${args.p_actor_name} test`,
      });
      return { data: true, error: null };
    }
    if (args.p_action === "edit") {
      const product = rows.find((row) => row.prodcode === args.p_prodcode && !row.is_deleted);
      if (!product) return { data: false, error: null };
      const changed = product.description !== args.p_description || product.unit !== args.p_unit;
      product.description = args.p_description;
      product.unit = args.p_unit;
      if (changed) product.stamp = `EDIT ${args.p_actor_name} test`;
      return { data: true, error: null };
    }
    if (args.p_action === "delete" || args.p_action === "restore") {
      const product = rows.find((row) =>
        row.prodcode === args.p_prodcode &&
        row.is_deleted === (args.p_action === "restore"),
      );
      if (!product) return { data: false, error: null };
      product.is_deleted = args.p_action === "delete";
      product.stamp = `${args.p_action.toUpperCase()} ${args.p_actor_name} test`;
      return { data: true, error: null };
    }
    return { data: null, error: { code: "22023" } };
  }

  const exports = {};
  vm.runInThisContext(`(function(exports, require) { ${compiled}\n})`)(exports, (name) => {
    if (name === "@/lib/auth/rights-authorization") {
      return {
        authorizeModule: async () => authorization,
        authorizeRight: async (right) => {
          calls.authorizedRights.push(right);
          if (!authorized || !grantedRights.includes(right)) {
            return { allowed: false, status: 403, error: "You do not have permission for this action." };
          }
          return { allowed: true, actor };
        },
        hasGrantedRight: (granted, right) => granted.some((entry) => entry.code === right),
      };
    }
    if (name === "@/lib/supabase/admin") return { getSupabaseAdminClient: () => ({ from, rpc }) };
    if (name === "@/lib/user-management/request") {
      return {
        isSameOriginRequest: (request) => request.headers.get("origin") === new URL(request.url).origin,
        readJsonRequestBody: async (request) => {
          try {
            return await request.json();
          } catch {
            return null;
          }
        },
      };
    }
    throw new Error(`Unexpected import: ${name}`);
  });
  return {
    GET: exports.GET,
    POST: exports.POST,
    PATCH: exports.PATCH,
    calls,
    rows,
    priceRows,
    salesDetailRows,
  };
}

test("regular product API is active-only and omits status and stamp", async () => {
  const { GET, calls } = setup({ role: "user" });
  const response = await GET(new Request("http://localhost/api/products"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.permissions.showAdminColumns, false);
  assert.equal(body.status, "active");
  assert.equal(body.statusCounts, null);
  assert.equal(calls.table, "v_active_products");
  assert.ok(body.products.every((row) => !("is_deleted" in row) && !("stamp" in row)));
  assert.equal(body.products.find((row) => row.prodcode === "PC0001").currentPrice, 454.54);
  assert.ok(calls.tables.includes("pricehist"));
  assert.ok(!calls.tables.includes("product_current_prices"));
  assert.ok(calls.filters.some(([column, value]) => column === "is_deleted" && value === false));
  assert.deepEqual(
    calls.lteFilters.filter(([column]) => column === "effdate"),
    [["effdate", philippineDate()]],
  );
  assert.deepEqual(
    calls.orders.filter(({ table }) => table === "pricehist").map(({ column, ascending }) => [column, ascending]),
    [["prodcode", true], ["effdate", false]],
  );
});

test("current price uses the Philippine date across the UTC date boundary", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2025-01-01T16:30:00.000Z"),
  });
  const { GET, calls } = setup({
    priceHistory: [
      { prodcode: "PC0001", effdate: "2025-01-01", unitprice: "10", is_deleted: false },
      { prodcode: "PC0001", effdate: "2025-01-02", unitprice: "20", is_deleted: false },
      { prodcode: "PC0001", effdate: "2025-01-03", unitprice: "30", is_deleted: false },
    ],
  });
  const response = await GET(new Request("http://localhost/api/products"));
  const body = await response.json();

  assert.equal(body.products.find((row) => row.prodcode === "PC0001").currentPrice, 20);
  assert.deepEqual(
    calls.lteFilters.filter(([column]) => column === "effdate"),
    [["effdate", "2025-01-02"]],
  );
});

test("admin product API includes status and stamp and combines search with status", async () => {
  const { GET, calls } = setup({ role: "admin" });
  const response = await GET(new Request("http://localhost/api/products?search=Gamer&status=active"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.permissions.showAdminColumns, true);
  assert.deepEqual(body.statusCounts, { all: 3, active: 2, inactive: 1 });
  assert.equal(body.products.length, 1);
  assert.ok("is_deleted" in body.products[0]);
  assert.ok("stamp" in body.products[0]);
  assert.equal(body.products[0].currentPrice, 454.54);
  assert.match(calls.search, /Gamer/);
  assert.ok(calls.filters.some((filter) => filter[0] === "is_deleted" && filter[1] === false));
});

test("admin status filter returns all, active-only, and inactive-only products", async () => {
  const { GET } = setup({ role: "admin" });
  const allResponse = await GET(new Request("http://localhost/api/products?status=all"));
  const activeResponse = await GET(new Request("http://localhost/api/products?status=active"));
  const inactiveResponse = await GET(new Request("http://localhost/api/products?status=inactive"));
  const all = await allResponse.json();
  const active = await activeResponse.json();
  const inactive = await inactiveResponse.json();

  assert.equal(all.products.length, 3);
  assert.deepEqual(new Set(all.products.map((product) => product.is_deleted)), new Set([false, true]));
  assert.deepEqual(all.statusCounts, { all: 3, active: 2, inactive: 1 });
  assert.equal(active.products.length, 2);
  assert.ok(active.products.every((product) => product.is_deleted === false));
  assert.deepEqual(active.statusCounts, { all: 3, active: 2, inactive: 1 });
  assert.equal(inactive.products.length, 1);
  assert.ok(inactive.products.every((product) => product.is_deleted === true));
  assert.equal(inactive.products[0].currentPrice, null);
  assert.deepEqual(inactive.statusCounts, { all: 3, active: 2, inactive: 1 });
});

test("product code and description searches combine with the selected status", async () => {
  const { GET } = setup({ role: "admin" });
  const codeResult = await GET(new Request("http://localhost/api/products?search=AK0001&status=active"));
  const descriptionResult = await GET(new Request("http://localhost/api/products?search=Pavilion&status=active"));
  const inactiveResult = await GET(new Request("http://localhost/api/products?search=Deleted&status=inactive"));

  assert.deepEqual((await codeResult.json()).products.map((product) => product.prodcode), ["AK0001"]);
  assert.deepEqual((await descriptionResult.json()).products.map((product) => product.prodcode), ["AK0001"]);
  assert.deepEqual((await inactiveResult.json()).products.map((product) => product.prodcode), ["OLD001"]);
});

test("unauthorized and regular restricted status requests are denied", async () => {
  const denied = setup({ authorized: false });
  assert.equal((await denied.GET(new Request("http://localhost/api/products"))).status, 403);
  const restricted = setup({ role: "user" });
  assert.equal((await restricted.GET(new Request("http://localhost/api/products?status=all"))).status, 403);
});

function mutationRequest(method, payload, origin = "http://localhost") {
  return new Request("http://localhost/api/products", {
    method,
    headers: {
      origin,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

test("Product creation trims fields and records the verified actor through its RPC", async () => {
  const { POST, calls, rows } = setup({
    grantedRights: ["products.add"],
    actorName: "Verified Alice",
  });
  const response = await POST(mutationRequest("POST", {
    prodcode: " NEW001 ",
    description: " New product ",
    unit: " pc ",
  }));

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { success: true });
  assert.deepEqual(calls.authorizedRights, ["products.add"]);
  assert.deepEqual(calls.rpcs[0], {
    name: "mutate_product_with_actor",
    args: {
      p_action: "add",
      p_prodcode: "NEW001",
      p_actor_name: "Verified Alice",
      p_description: "New product",
      p_unit: "pc",
    },
  });
  assert.equal(rows.find((row) => row.prodcode === "NEW001").stamp, "ADD Verified Alice test");
});

test("duplicate Product Code returns HTTP 409", async () => {
  const { POST, calls } = setup({ grantedRights: ["products.add"] });
  const response = await POST(mutationRequest("POST", { prodcode: "PC0001" }));

  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /already exists/i);
  assert.equal(calls.rpcs.length, 1);
});

test("Product creation rejects missing code, invalid unit, and overlong description", async () => {
  const invalidPayloads = [
    { prodcode: "   " },
    { prodcode: "NEW001", unit: "box" },
    { prodcode: "NEW001", description: "x".repeat(31) },
  ];

  for (const payload of invalidPayloads) {
    const { POST, calls } = setup({ grantedRights: ["products.add"] });
    const response = await POST(mutationRequest("POST", payload));
    assert.equal(response.status, 400);
    assert.equal(calls.rpcs.length, 0);
  }
});

test("Product creation rejects client-supplied actor identity and unauthorized requests", async () => {
  const suppliedActor = setup({ grantedRights: ["products.add"] });
  const suppliedResponse = await suppliedActor.POST(mutationRequest("POST", {
    prodcode: "NEW001",
    actorName: "Untrusted User",
  }));
  assert.equal(suppliedResponse.status, 400);
  assert.equal(suppliedActor.calls.rpcs.length, 0);

  const unauthorized = setup();
  const unauthorizedResponse = await unauthorized.POST(
    mutationRequest("POST", { prodcode: "NEW001" }),
  );
  assert.equal(unauthorizedResponse.status, 403);
  assert.equal(unauthorized.calls.rpcs.length, 0);
});

test("Product edit updates only description and unit and records the verified actor", async () => {
  const { PATCH, calls, rows } = setup({
    grantedRights: ["products.edit"],
    actorName: "Verified Bob",
  });
  const response = await PATCH(mutationRequest("PATCH", {
    action: "edit",
    prodcode: "PC0001",
    description: " Updated description ",
    unit: " mtr ",
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true });
  assert.deepEqual(calls.authorizedRights, ["products.edit"]);
  assert.equal(calls.rpcs[0].args.p_prodcode, "PC0001");
  assert.equal(calls.rpcs[0].args.p_actor_name, "Verified Bob");
  assert.equal(rows.find((row) => row.prodcode === "PC0001").prodcode, "PC0001");
  assert.equal(rows.find((row) => row.prodcode === "PC0001").description, "Updated description");
  assert.equal(rows.find((row) => row.prodcode === "PC0001").unit, "mtr");
  assert.equal(rows.find((row) => row.prodcode === "PC0001").stamp, "EDIT Verified Bob test");
});

test("Product edit returns 404 for inactive and nonexistent Products", async () => {
  const { PATCH } = setup({ grantedRights: ["products.edit"] });
  const inactive = await PATCH(mutationRequest("PATCH", {
    action: "edit",
    prodcode: "OLD001",
    description: "Changed",
    unit: null,
  }));
  const missing = await PATCH(mutationRequest("PATCH", {
    action: "edit",
    prodcode: "MISSNG",
    description: "Changed",
    unit: null,
  }));

  assert.equal(inactive.status, 404);
  assert.equal(missing.status, 404);
});

test("Product edit rejects unexpected fields and client-supplied actor identity", async () => {
  const { PATCH, calls } = setup({ grantedRights: ["products.edit"] });
  const invalid = await PATCH(mutationRequest("PATCH", {
    action: "edit",
    prodcode: "PC0001",
    description: "Changed",
    unit: "ea",
    p_actor_name: "Untrusted User",
  }));

  assert.equal(invalid.status, 400);
  assert.equal(calls.rpcs.length, 0);
});

test("Product edit rejects invalid fields and unauthorized requests", async () => {
  const invalid = setup({ grantedRights: ["products.edit"] });
  const invalidResponse = await invalid.PATCH(mutationRequest("PATCH", {
    action: "edit",
    prodcode: "PC0001",
    description: "x".repeat(31),
    unit: "ea",
  }));
  assert.equal(invalidResponse.status, 400);
  assert.equal(invalid.calls.rpcs.length, 0);

  const unauthorized = setup();
  const unauthorizedResponse = await unauthorized.PATCH(mutationRequest("PATCH", {
    action: "edit",
    prodcode: "PC0001",
    description: "Changed",
    unit: "ea",
  }));
  assert.equal(unauthorizedResponse.status, 403);
  assert.equal(unauthorized.calls.rpcs.length, 0);
});

test("Product mutations leave price history untouched", async () => {
  const { POST, PATCH, calls, priceRows } = setup({
    grantedRights: ["products.add", "products.edit"],
  });
  const before = priceRows.map((row) => ({ ...row }));

  assert.equal((await POST(mutationRequest("POST", { prodcode: "NEW001" }))).status, 201);
  assert.equal((await PATCH(mutationRequest("PATCH", {
    action: "edit",
    prodcode: "PC0001",
    description: "Changed",
    unit: null,
  }))).status, 200);
  assert.deepEqual(priceRows, before);
  assert.deepEqual(calls.tables, []);
});

test("Product delete and restore use the delete right and verified actor", async () => {
  const { PATCH, calls, rows, priceRows } = setup({
    grantedRights: ["products.delete"],
    actorName: "Verified Manager",
  });
  const beforePrices = priceRows.map((row) => ({ ...row }));

  const deleted = await PATCH(mutationRequest("PATCH", {
    action: "delete",
    prodcode: "PC0001",
  }));
  assert.equal(deleted.status, 200);
  assert.equal(rows.find((row) => row.prodcode === "PC0001").is_deleted, true);
  assert.equal(rows.find((row) => row.prodcode === "PC0001").stamp, "DELETE Verified Manager test");
  assert.deepEqual(calls.authorizedRights, ["products.delete"]);

  const restored = await PATCH(mutationRequest("PATCH", {
    action: "restore",
    prodcode: "PC0001",
  }));
  assert.equal(restored.status, 403);
  assert.equal(rows.find((row) => row.prodcode === "PC0001").is_deleted, true);

  assert.deepEqual(priceRows, beforePrices);
});

test("Admin or superadmin can restore; delete and restore return 404 for wrong state", async () => {
  const admin = setup({
    role: "admin",
    grantedRights: ["products.delete"],
    actorName: "Verified Admin",
  });
  const originalSalesDetails = admin.salesDetailRows.map((row) => ({ ...row }));
  assert.equal((await admin.PATCH(mutationRequest("PATCH", {
    action: "delete",
    prodcode: "PC0001",
  }))).status, 200);
  assert.deepEqual(admin.salesDetailRows, originalSalesDetails);
  assert.equal((await admin.PATCH(mutationRequest("PATCH", {
    action: "delete",
    prodcode: "PC0001",
  }))).status, 404);
  assert.equal((await admin.PATCH(mutationRequest("PATCH", {
    action: "restore",
    prodcode: "PC0001",
  }))).status, 200);
  assert.deepEqual(admin.salesDetailRows, originalSalesDetails);
  assert.equal((await admin.PATCH(mutationRequest("PATCH", {
    action: "restore",
    prodcode: "PC0001",
  }))).status, 404);
});

test("Product delete and restore reject unexpected fields and unauthorized requests", async () => {
  const invalid = setup({ grantedRights: ["products.delete"] });
  const invalidResponse = await invalid.PATCH(mutationRequest("PATCH", {
    action: "delete",
    prodcode: "PC0001",
    actorName: "Untrusted",
  }));
  assert.equal(invalidResponse.status, 400);
  assert.equal(invalid.calls.rpcs.length, 0);

  const unauthorized = setup();
  const unauthorizedResponse = await unauthorized.PATCH(mutationRequest("PATCH", {
    action: "delete",
    prodcode: "PC0001",
  }));
  assert.equal(unauthorizedResponse.status, 403);
  assert.equal(unauthorized.calls.rpcs.length, 0);
});

test("Product mutations reject requests without a same-origin header", async () => {
  const { POST, calls } = setup({ grantedRights: ["products.add"] });
  const response = await POST(mutationRequest("POST", { prodcode: "NEW001" }, "https://evil.example"));
  assert.equal(response.status, 403);
  assert.equal(calls.rpcs.length, 0);
});

test("DEV-05 migration widens Product stamp without rewriting rows or touching unrelated tables", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL("../supabase/migration/dev05_product_actor_mutations.sql", import.meta.url)),
    "utf8",
  );
  const schemaChange = migration.split("CREATE OR REPLACE FUNCTION")[0];

  assert.match(schemaChange, /ALTER TABLE public\.product\s+ALTER COLUMN stamp TYPE TEXT;/i);
  assert.doesNotMatch(
    schemaChange,
    /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+(?:ONLY\s+)?(?:public\.)?(?:product|product_active)\b/i,
  );
  assert.doesNotMatch(
    schemaChange,
    /\bDROP\b(?!\s+VIEW\s+public\.product_active\s*;)/i,
  );
  assert.doesNotMatch(migration, /public\.(?:customer|pricehist)\b/i);
});

test("DEV-06 migration preserves linked records and adds state-aware Product mutations", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL("../supabase/migration/dev06_product_soft_delete_restore.sql", import.meta.url)),
    "utf8",
  );

  assert.match(
    migration,
    /WHEN 'product' THEN\s+v_n := 0;/i,
  );
  assert.doesNotMatch(
    migration,
    /WHEN 'product' THEN[\s\S]*?(DELETE\s+FROM|TRUNCATE\s+TABLE)[\s\S]*?END CASE/i,
  );
  assert.match(
    migration,
    /p_action IS NULL OR p_action NOT IN \('add', 'edit', 'delete', 'restore'\)/i,
  );
  assert.match(
    migration,
    /SET is_deleted = \(p_action = 'delete'\)[\s\S]*?WHERE prodcode = v_prodcode AND is_deleted = \(p_action = 'restore'\)/i,
  );
  assert.match(
    migration,
    /IF v_description IS NOT NULL AND char_length\(v_description\) > 30 THEN\s+RAISE EXCEPTION 'Invalid Product Description'/i,
  );
  assert.match(
    migration,
    /IF v_unit IS NOT NULL AND v_unit NOT IN \('pc', 'ea', 'mtr', 'pkg', 'ltr'\) THEN\s+RAISE EXCEPTION 'Invalid Product Unit'/i,
  );
  assert.doesNotMatch(migration, /GRANT UPDATE\s*\(is_deleted\)/i);
});
