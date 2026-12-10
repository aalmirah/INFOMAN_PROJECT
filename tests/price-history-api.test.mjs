import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const source = fs.readFileSync(
  fileURLToPath(new URL("../app/api/products/[prodcode]/prices/route.ts", import.meta.url)),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const initialPrices = [
  { prodcode: "PC0001", effdate: "2010-07-12", unitprice: "454.54", is_deleted: false, stamp: "ADD system" },
  { prodcode: "PC0001", effdate: "2010-05-15", unitprice: "499.99", is_deleted: true, stamp: "DELETE system" },
];

function setup({
  role = "admin",
  authorized = true,
  grantedRights = [],
  actorName = "Verified Price Manager",
} = {}) {
  const products = [
    { prodcode: "PC0001", is_deleted: false },
    { prodcode: "OLD001", is_deleted: true },
  ];
  const prices = initialPrices.map((price) => ({ ...price }));
  const salesDetails = [{ transno: "TR0001", prodcode: "PC0001", quantity: 2 }];
  const auditRows = [];
  const calls = { tables: [], rights: [], rpcs: [] };
  const actor = { role, name: actorName };
  const rights = grantedRights.map((code) => ({ code }));

  function from(table) {
    calls.tables.push(table);
    const state = { selected: "", filters: [], order: null };
    const query = {
      select(columns) {
        state.selected = columns.split(",").map((column) => column.trim());
        return this;
      },
      eq(column, value) {
        state.filters.push([column, value]);
        return this;
      },
      order(column, options) {
        state.order = { column, ...options };
        return this;
      },
      async maybeSingle() {
        const rows = table === "v_active_products"
          ? products.filter((product) => !product.is_deleted)
          : products;
        const product = rows.find((row) =>
          state.filters.every(([column, value]) => row[column] === value),
        );
        if (!product) return { data: null, error: null };
        return {
          data: Object.fromEntries(state.selected.map((column) => [column, product[column]])),
          error: null,
        };
      },
      then(resolve, reject) {
        let rows = table === "pricehist" ? prices : [];
        rows = rows.filter((row) =>
          state.filters.every(([column, value]) => row[column] === value),
        );
        if (state.order?.ascending === false) {
          rows = [...rows].sort((a, b) =>
            b[state.order.column].localeCompare(a[state.order.column]),
          );
        }
        return Promise.resolve({
          data: rows.map((row) => Object.fromEntries(
            state.selected.map((column) => [column, row[column]]),
          )),
          error: null,
        }).then(resolve, reject);
      },
    };
    return query;
  }

  async function rpc(name, args) {
    calls.rpcs.push({ name, args });
    assert.equal(name, "mutate_pricehist_with_actor");
    const action = args.p_action;
    if (action === "add") {
      if (prices.some((price) =>
        price.prodcode === args.p_prodcode && price.effdate === args.p_target_effdate,
      )) {
        return { data: null, error: { code: "23505" } };
      }
      const row = {
        prodcode: args.p_prodcode,
        effdate: args.p_target_effdate,
        unitprice: args.p_unit_price,
        is_deleted: false,
        stamp: `ADD ${args.p_actor_name}`,
      };
      prices.push(row);
      auditRows.push({ action: "ADD", action_by: args.p_actor_name, row: { ...row } });
      return { data: true, error: null };
    }

    const row = prices.find((price) =>
      price.prodcode === args.p_prodcode &&
      price.effdate === args.p_source_effdate &&
      (action === "restore" ? price.is_deleted : !price.is_deleted),
    );
    if (!row) return { data: false, error: null };
    const oldValues = { ...row };

    if (action === "edit") {
      if (prices.some((price) =>
        price.prodcode === args.p_prodcode &&
        price.effdate === args.p_target_effdate &&
        price !== row,
      )) {
        return { data: null, error: { code: "23505" } };
      }
      row.effdate = args.p_target_effdate;
      row.unitprice = args.p_unit_price;
      row.stamp = `EDIT ${args.p_actor_name}`;
      auditRows.push({
        action: "EDIT",
        action_by: args.p_actor_name,
        oldValues,
        newValues: { ...row },
      });
      return { data: true, error: null };
    }

    if (action === "restore") {
      row.is_deleted = false;
      row.stamp = `RESTORE ${args.p_actor_name}`;
      auditRows.push({
        action: "RESTORE",
        action_by: args.p_actor_name,
        oldValues,
        newValues: { ...row },
      });
      return { data: true, error: null };
    }

    row.is_deleted = true;
    row.stamp = `DELETE ${args.p_actor_name}`;
    auditRows.push({
      action: "DELETE",
      action_by: args.p_actor_name,
      oldValues,
      newValues: { ...row },
    });
    return { data: true, error: null };
  }

  const exports = {};
  vm.runInThisContext(`(function(exports, require) { ${compiled}\n})`)(
    exports,
    (name) => {
      if (name === "@/lib/auth/rights-authorization") {
        return {
          authorizeModule: async () => authorized
            ? { allowed: true, actor, rights }
            : { allowed: false, status: 403, error: "Access denied." },
          authorizeRight: async (right) => {
            calls.rights.push(right);
            const databaseRight = ({
              "products.price_add": "PRICE_ADD",
              "products.price_edit": "PRICE_EDIT",
              "products.price_delete": "PRICE_DELETE",
            })[right];
            return authorized && (grantedRights.includes(right) ||
              grantedRights.includes(databaseRight))
              ? { allowed: true, actor }
              : { allowed: false, status: 403, error: "Access denied." };
          },
          hasGrantedRight: (granted, right) => granted.some((entry) =>
            entry.code === right ||
            entry.code === ({
              "products.price_add": "PRICE_ADD",
              "products.price_edit": "PRICE_EDIT",
              "products.price_delete": "PRICE_DELETE",
            })[right],
          ),
        };
      }
      if (name === "@/lib/supabase/admin") {
        return { getSupabaseAdminClient: () => ({ from, rpc }) };
      }
      if (name === "@/lib/user-management/request") {
        return {
          isSameOriginRequest: (request) =>
            request.headers.get("origin") === new URL(request.url).origin,
          readJsonRequestBody: async (request) => {
            try {
              return await request.json();
            } catch {
              return null;
            }
          },
        };
      }
      throw new Error(`Unexpected dependency: ${name}`);
    },
  );
  return { ...exports, calls, products, prices, salesDetails, auditRows };
}

function context(prodcode = "PC0001") {
  return { params: Promise.resolve({ prodcode }) };
}

function request(method, payload, origin = "http://localhost") {
  return new Request("http://localhost/api/products/PC0001/prices", {
    method,
    headers: {
      origin,
      "content-type": "application/json",
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
}

test("Price History list returns active and soft-deleted rows with mapped rights", async () => {
  const { GET } = setup({ grantedRights: ["PRICE_ADD", "PRICE_DELETE"] });
  const response = await GET(request("GET"), context());
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(payload.prices.map((row) => row.effdate), ["2010-07-12", "2010-05-15"]);
  assert.deepEqual(payload.prices.map((row) => row.is_deleted), [false, true]);
  assert.deepEqual(payload.permissions, {
    showAdminColumns: true,
    canAdd: true,
    canEdit: false,
    canDelete: true,
    canRestore: true,
  });
});

test("Price History list hides status and stamp columns and inactive rows from User", async () => {
  const { GET } = setup({
    role: "user",
    grantedRights: ["PRICE_ADD", "PRICE_EDIT", "PRICE_DELETE"],
  });
  const response = await GET(request("GET"), context());
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.permissions.showAdminColumns, false);
  assert.equal(payload.permissions.canRestore, false);
  assert.deepEqual(payload.prices, [
    { effdate: "2010-07-12", unitprice: 454.54 },
  ]);
  assert.equal(Object.hasOwn(payload.prices[0], "is_deleted"), false);
  assert.equal(Object.hasOwn(payload.prices[0], "stamp"), false);
});

test("Add, edit, and soft-delete use the verified actor and leave Sales Detail unchanged", async () => {
  const { POST, PATCH, DELETE, calls, prices, salesDetails, auditRows } = setup({
    grantedRights: ["PRICE_ADD", "PRICE_EDIT", "PRICE_DELETE"],
  });
  const originalSalesDetails = salesDetails.map((row) => ({ ...row }));

  const added = await POST(request("POST", {
    effdate: "2030-01-15",
    unitprice: "10.25",
  }), context());
  assert.equal(added.status, 200);
  assert.deepEqual(calls.rpcs[0], {
    name: "mutate_pricehist_with_actor",
    args: {
      p_action: "add",
      p_prodcode: "PC0001",
      p_source_effdate: null,
      p_target_effdate: "2030-01-15",
      p_unit_price: "10.25",
      p_actor_name: "Verified Price Manager",
    },
  });

  const edited = await PATCH(request("PATCH", {
    sourceEffdate: "2030-01-15",
    effdate: "2030-02-01",
    unitprice: "12.5",
  }), context());
  assert.equal(edited.status, 200);
  assert.equal(prices.find((row) => row.effdate === "2030-02-01").unitprice, "12.50");

  const deleted = await DELETE(request("DELETE", { effdate: "2030-02-01" }), context());
  assert.equal(deleted.status, 200);
  assert.equal(prices.find((row) => row.effdate === "2030-02-01").is_deleted, true);
  assert.deepEqual(auditRows.map((entry) => [entry.action, entry.action_by]), [
    ["ADD", "Verified Price Manager"],
    ["EDIT", "Verified Price Manager"],
    ["DELETE", "Verified Price Manager"],
  ]);
  assert.deepEqual(salesDetails, originalSalesDetails);
});

test("Price mutation rejects missing, malformed, non-positive, and over-precision values", async () => {
  const invalidAdds = [
    {},
    { effdate: "2030-01-01" },
    { unitprice: "5.00" },
    { effdate: "2030-02-30", unitprice: "5.00" },
    { effdate: "not-a-date", unitprice: "5.00" },
    { effdate: "2030-01-01", unitprice: "0" },
    { effdate: "2030-01-01", unitprice: "-1" },
    { effdate: "2030-01-01", unitprice: "1.001" },
    { effdate: "2030-01-01", unitprice: "100000000" },
    { effdate: "2030-01-01", unitprice: "5.00", actorName: "Forged" },
  ];

  for (const payload of invalidAdds) {
    const { POST, calls } = setup({ grantedRights: ["PRICE_ADD"] });
    const response = await POST(request("POST", payload), context());
    assert.equal(response.status, 400, JSON.stringify(payload));
    assert.equal(calls.rpcs.length, 0);
  }

  const invalidEdit = setup({ grantedRights: ["PRICE_EDIT"] });
  assert.equal((await invalidEdit.PATCH(request("PATCH", {
    sourceEffdate: "2010-07-12",
    effdate: "2030-01-01",
    unitprice: null,
  }), context())).status, 400);
  assert.equal(invalidEdit.calls.rpcs.length, 0);

  const invalidDelete = setup({ grantedRights: ["PRICE_DELETE"] });
  assert.equal((await invalidDelete.DELETE(request("DELETE", {
    effdate: "2030-02-30",
  }), context())).status, 400);
  assert.equal(invalidDelete.calls.rpcs.length, 0);
});

test("Duplicate effective dates return conflicts without changing existing records", async () => {
  const add = setup({ grantedRights: ["PRICE_ADD"] });
  const addResponse = await add.POST(request("POST", {
    effdate: "2010-07-12",
    unitprice: "15.00",
  }), context());
  assert.equal(addResponse.status, 409);

  const edit = setup({ grantedRights: ["PRICE_EDIT"] });
  const editResponse = await edit.PATCH(request("PATCH", {
    sourceEffdate: "2010-07-12",
    effdate: "2010-05-15",
    unitprice: "15.00",
  }), context());
  assert.equal(editResponse.status, 409);
  assert.equal(edit.prices.find((price) => price.effdate === "2010-07-12").unitprice, "454.54");
});

test("Unauthorized and cross-origin price mutations are rejected", async () => {
  const add = setup();
  assert.equal((await add.POST(request("POST", {
    effdate: "2030-01-01",
    unitprice: "1.00",
  }), context())).status, 403);
  assert.equal((await add.PATCH(request("PATCH", {
    sourceEffdate: "2010-07-12",
    effdate: "2030-01-01",
    unitprice: "1.00",
  }), context())).status, 403);
  assert.equal((await add.DELETE(request("DELETE", {
    effdate: "2010-07-12",
  }), context())).status, 403);
  assert.equal((await add.PATCH(request("PATCH", {
    action: "restore",
    effdate: "2010-05-15",
  }), context())).status, 403);
  assert.equal(add.calls.rpcs.length, 0);

  const regularUser = setup({
    role: "user",
    grantedRights: ["PRICE_DELETE"],
  });
  assert.equal((await regularUser.PATCH(request("PATCH", {
    action: "restore",
    effdate: "2010-05-15",
  }), context())).status, 403);
  assert.equal(regularUser.calls.rpcs.length, 0);

  const crossOrigin = setup({ grantedRights: ["PRICE_ADD"] });
  assert.equal((await crossOrigin.POST(request("POST", {
    effdate: "2030-01-01",
    unitprice: "1.00",
  }, "https://evil.example"), context())).status, 403);
  assert.equal(crossOrigin.calls.rpcs.length, 0);
});

test("Restore reactivates only inactive records and records the verified actor", async () => {
  const restored = setup({ grantedRights: ["PRICE_DELETE"] });
  const oldPrice = { ...restored.prices.find((row) => row.effdate === "2010-05-15") };
  const response = await restored.PATCH(request("PATCH", {
    action: "restore",
    effdate: "2010-05-15",
  }), context());

  assert.equal(response.status, 200);
  assert.deepEqual(restored.calls.rpcs[0], {
    name: "mutate_pricehist_with_actor",
    args: {
      p_action: "restore",
      p_prodcode: "PC0001",
      p_source_effdate: "2010-05-15",
      p_target_effdate: null,
      p_unit_price: null,
      p_actor_name: "Verified Price Manager",
    },
  });
  const price = restored.prices.find((row) => row.effdate === "2010-05-15");
  assert.equal(price.is_deleted, false);
  assert.equal(price.effdate, oldPrice.effdate);
  assert.equal(price.prodcode, oldPrice.prodcode);
  assert.equal(price.unitprice, oldPrice.unitprice);
  assert.equal(price.stamp, "RESTORE Verified Price Manager");
  assert.deepEqual(restored.auditRows.map((entry) => [entry.action, entry.action_by]), [
    ["RESTORE", "Verified Price Manager"],
  ]);

  const active = setup({ grantedRights: ["PRICE_DELETE"] });
  const activeBefore = { ...active.prices[0] };
  const activeRestore = await active.PATCH(request("PATCH", {
    action: "restore",
    effdate: active.prices[0].effdate,
  }), context());
  assert.equal(activeRestore.status, 404);
  assert.deepEqual(active.prices[0], activeBefore);
  assert.equal(active.auditRows.length, 0);
});

test("Price History migration selects current active prices and records actor-aware soft deletes", () => {
  const migration = fs.readFileSync(
    fileURLToPath(new URL("../db/migrations/002_dev07_price_history.sql", import.meta.url)),
    "utf8",
  );
  const schema = fs.readFileSync(
    fileURLToPath(new URL("../database/schema.sql", import.meta.url)),
    "utf8",
  );
  const restoreMigration = fs.readFileSync(
    fileURLToPath(new URL("../db/migrations/003_dev07_price_history_restore.sql", import.meta.url)),
    "utf8",
  );

  assert.match(migration, /ALTER COLUMN unitprice SET NOT NULL/i);
  assert.match(migration, /CHECK \(unitprice > 0\)/i);
  assert.match(migration, /WHERE NOT is_deleted\s+AND effdate <= CURRENT_DATE/i);
  const stampMigration = migration.match(
    /DO \$pricehist_stamp\$([\s\S]*?)\$pricehist_stamp\$;/i,
  )?.[1];
  assert.ok(stampMigration);
  assert.ok(
    stampMigration.indexOf("DROP VIEW public.pricehist_active") <
      stampMigration.indexOf("ALTER TABLE public.pricehist"),
  );
  assert.match(stampMigration, /CREATE VIEW public\.pricehist_active AS\s+SELECT \* FROM public\.pricehist WHERE NOT is_deleted/i);
  assert.match(stampMigration, /aclexplode\(v_view_acl\)/i);
  assert.match(stampMigration, /aclexplode\(v_new_view_acl\)/i);
  assert.match(stampMigration, /REVOKE ALL PRIVILEGES ON (?:VIEW|TABLE) public\.pricehist_active/i);
  assert.match(stampMigration, /GRANT %s ON (?:VIEW|TABLE) public\.pricehist_active TO %s%s/i);
  assert.match(stampMigration, /ALTER VIEW public\.pricehist_active OWNER TO/i);
  assert.doesNotMatch(stampMigration, /DROP VIEW[^;]*CASCADE/i);
  assert.match(migration, /set_config\('app\.username', v_actor_name, true\)/i);
  assert.match(migration, /SET is_deleted = TRUE/i);
  assert.doesNotMatch(migration, /DELETE\s+FROM\s+public\.pricehist/i);
  assert.match(schema, /unitPrice DECIMAL\(10,2\) NOT NULL/i);
  assert.match(schema, /effdate <= CURRENT_DATE/i);
  assert.match(restoreMigration, /p_action NOT IN \('add', 'edit', 'delete', 'restore'\)/i);
  assert.match(
    restoreMigration,
    /SET is_deleted = \(p_action = 'delete'\)[\s\S]*?AND is_deleted = \(p_action = 'restore'\)/i,
  );
  assert.match(restoreMigration, /SECURITY INVOKER/i);
  assert.match(restoreMigration, /SET search_path = pg_catalog, public, pg_temp/i);
  assert.doesNotMatch(restoreMigration, /\bDROP\s+(?:TABLE|FUNCTION)\b/i);
  assert.match(schema, /p_action NOT IN \('add', 'edit', 'delete', 'restore'\)/i);
  assert.match(
    schema,
    /SET is_deleted = \(p_action = 'delete'\)[\s\S]*?AND is_deleted = \(p_action = 'restore'\)/i,
  );
  const stampWidening = schema.indexOf(
    "EXECUTE format('ALTER TABLE %I ALTER COLUMN stamp TYPE TEXT', r.tbl)",
  );
  const activeViewCreation = schema.indexOf(
    "EXECUTE format('CREATE VIEW %I AS SELECT * FROM %I WHERE NOT is_deleted'",
  );
  assert.ok(stampWidening >= 0 && stampWidening < activeViewCreation);
});
