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
  { prodcode: "PC0001", effdate: "2010-07-12", unitprice: "454.54" },
  { prodcode: "PC0001", effdate: "2010-05-15", unitprice: "499.99" },
  { prodcode: "AK0001", effdate: "2010-05-15", unitprice: "12" },
];

function setup({ role = "user", authorized = true, queryError = false } = {}) {
  const calls = { table: null, columns: null, filters: [], search: null, productCodes: null };
  const actor = { role, name: "Test User" };
  const authorization = authorized
    ? { allowed: true, actor, rights: [] }
    : { allowed: false, status: 403, error: "You do not have permission for this module." };

  function from(table) {
    if (table !== "pricehist") calls.table = table;
    const state = { columns: null, filters: [], search: null, codes: null, limit: null, head: false, order: null };
    function execute() {
      if (queryError) return Promise.resolve({ data: null, count: null, error: { code: "test-error" } });
      if (table === "pricehist") {
        let rows = prices.filter((row) => !state.codes || state.codes.includes(row.prodcode));
        if (state.order?.ascending === false) rows = [...rows].sort((a, b) => b.effdate.localeCompare(a.effdate));
        if (state.limit === 0) rows = [];
        return Promise.resolve({ data: rows, count: null, error: null });
      }
      let rows = products.map((row) => ({ ...row }));
      if (table === "v_active_products") rows = rows.filter((row) => !row.is_deleted);
      rows = rows.filter((row) => state.filters.every(([column, value]) => row[column] === value));
      if (state.search) {
        const terms = state.search.split(",").map((part) => {
          const match = /^(prodcode|description)\.ilike\.\*(.*)\*$/.exec(part);
          assert.ok(match);
          return match[2].toLowerCase();
        });
        rows = rows.filter((row) =>
          terms.some((term) =>
            row.prodcode.toLowerCase().includes(term) ||
            (row.description ?? "").toLowerCase().includes(term),
          ),
        );
      }
      if (state.head) {
        return Promise.resolve({ data: null, count: rows.length, error: null });
      }
      const selected = state.columns.split(",").map((column) => column.trim());
      return Promise.resolve({
        data: rows.map((row) => Object.fromEntries(selected.map((column) => [column, row[column]]))),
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
      or(expression) { state.search = expression; calls.search = expression; return this; },
      in(column, values) { assert.equal(column, "prodcode"); state.codes = values; calls.productCodes = values; return this; },
      order(column, options) { state.order = { column, ...options }; return this; },
      limit(value) { state.limit = value; return this; },
      then(resolve, reject) { return execute().then(resolve, reject); },
    };
    return query;
  }

  const exports = {};
  vm.runInThisContext(`(function(exports, require) { ${compiled}\n})`)(exports, (name) => {
    if (name === "@/lib/auth/rights-authorization") return { authorizeModule: async () => authorization };
    if (name === "@/lib/supabase/admin") return { getSupabaseAdminClient: () => ({ from }) };
    throw new Error(`Unexpected import: ${name}`);
  });
  return { GET: exports.GET, calls };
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
