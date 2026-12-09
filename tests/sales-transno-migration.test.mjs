import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const migration = fs.readFileSync(
  fileURLToPath(new URL(
    "../supabase/migration/dev17_sales_header_actor_mutations.sql",
    import.meta.url,
  )),
  "utf8",
);
const schema = fs.readFileSync(
  fileURLToPath(new URL("../database/schema.sql", import.meta.url)),
  "utf8",
);
const hopeSalesTotalsMigration = fs.readFileSync(
  fileURLToPath(new URL("../db/migrations/hope/012_sales_totals.sql", import.meta.url)),
  "utf8",
);

function salesListFunction() {
  const start = migration.indexOf("FUNCTION public.sales_list_with_totals");
  return migration.slice(start, migration.indexOf("$function$;", start));
}

test("Sales transaction sequence initializes from existing TR numbers without changing sales rows", () => {
  assert.match(migration, /CREATE SEQUENCE public\.sales_transno_seq/);
  assert.match(migration, /MAX\(substring\(transno FROM 3\)::bigint\)/);
  assert.match(migration, /setval\('public\.sales_transno_seq', v_highest \+ 1, false\)/);
  assert.match(migration, /nextval\('public\.sales_transno_seq'::regclass\)/);
  assert.match(migration, /v_transno := 'TR' \|\| pg_catalog\.lpad\(v_next::text, 6, '0'\)/);
  assert.doesNotMatch(migration, /UPDATE\s+public\.sales\s+SET\s+transno/i);
});

test("Sales RPCs use invoker security and are executable only by service_role", () => {
  for (const functionName of [
    "sales_list_with_totals",
    "reserve_sale_transno",
    "release_sale_transno",
    "mutate_sale_with_actor",
  ]) {
    const start = migration.indexOf(`FUNCTION public.${functionName}`);
    assert.notEqual(start, -1, `Missing function ${functionName}`);
    const section = migration.slice(start, start + 900);
    assert.match(section, /SECURITY INVOKER/);
    assert.match(migration, new RegExp(
      `REVOKE ALL ON FUNCTION public\\.${functionName}[\\s\\S]*?FROM PUBLIC, anon, authenticated`,
    ));
    assert.match(migration, new RegExp(
      `GRANT EXECUTE ON FUNCTION public\\.${functionName}[\\s\\S]*?TO service_role`,
    ));
  }
});

test("Sales detail quantity is required without changing its existing check", () => {
  assert.match(
    schema,
    /quantity DECIMAL\(10,2\) NOT NULL CONSTRAINT quantity_ck\s+CHECK \(quantity >= 0\.0\)/,
  );
});

test("Migration checks for existing NULL quantities before setting NOT NULL", () => {
  const preflightStart = migration.indexOf("DO $salesdetail_quantity_preflight$");
  const preflightEnd = migration.indexOf(
    "$salesdetail_quantity_preflight$;",
    preflightStart,
  );
  const alterIndex = migration.search(
    /ALTER TABLE public\.salesdetail\s+ALTER COLUMN quantity SET NOT NULL;/,
  );
  assert.ok(preflightStart >= 0);
  assert.ok(preflightEnd > preflightStart);
  assert.ok(alterIndex > preflightEnd);
  const preflight = migration.slice(preflightStart, preflightEnd);
  assert.match(preflight, /FROM public\.salesdetail\s+WHERE quantity IS NULL/);
  assert.match(preflight, /RAISE EXCEPTION[\s\S]*NULL quantities/);
  assert.doesNotMatch(migration, /UPDATE\s+public\.salesdetail\s+SET\s+quantity/i);
  assert.match(migration, /^BEGIN;/);
  assert.match(migration, /COMMIT;\s*$/);
});

test("Valid Sales totals use the latest applicable non-deleted historical price", () => {
  const listFunction = salesListFunction();
  assert.match(
    listFunction,
    /history\.effdate <= sale\.salesdate\s+AND history\.is_deleted = false\s+ORDER BY history\.effdate DESC\s+LIMIT 1/,
  );
  assert.match(listFunction, /pg_catalog\.sum\(detail\.quantity \* price\.unitprice\)/);
});

test("HOPE sales line amounts preserve unrounded quantity-times-price values", () => {
  assert.match(
    hopeSalesTotalsMigration,
    /detail\.quantity \* effective_price\.unitprice AS line_total/,
  );
  assert.doesNotMatch(hopeSalesTotalsMigration, /round\s*\(\s*detail\.quantity/i);
});

test("A NULL quantity makes the total unavailable", () => {
  const listFunction = salesListFunction();
  assert.match(listFunction, /detail\.is_deleted = false/);
  assert.match(
    listFunction,
    /pg_catalog\.bool_or\(detail\.quantity IS NULL OR price\.unitprice IS NULL\)/,
  );
  assert.match(
    listFunction,
    /CASE\s+WHEN calculated_total\.has_incomplete_detail THEN NULL/,
  );
});

test("A missing historical price makes the total unavailable", () => {
  const listFunction = salesListFunction();
  assert.match(listFunction, /LEFT JOIN LATERAL\s+\([\s\S]*?FROM public\.pricehist AS history/);
  assert.match(
    listFunction,
    /history\.effdate <= sale\.salesdate\s+AND history\.is_deleted = false/,
  );
  assert.match(
    listFunction,
    /pg_catalog\.bool_or\(detail\.quantity IS NULL OR price\.unitprice IS NULL\)/,
  );
  assert.match(
    listFunction,
    /CASE\s+WHEN calculated_total\.has_incomplete_detail THEN NULL/,
  );
});

test("Transactions without active detail lines total zero", () => {
  const listFunction = salesListFunction();
  assert.match(
    listFunction,
    /WHERE detail\.transno = sale\.transno\s+AND detail\.is_deleted = false/,
  );
  assert.match(
    listFunction,
    /COALESCE\(\s*pg_catalog\.bool_or\(detail\.quantity IS NULL OR price\.unitprice IS NULL\),\s*false\s*\)/,
  );
  assert.match(
    listFunction,
    /ELSE COALESCE\(calculated_total\.total, 0\)/,
  );
});

test("Sales creation consumes a reservation tied to the verified user", () => {
  assert.match(
    migration,
    /REVOKE ALL ON TABLE public\.sales_transno_reservations\s+FROM PUBLIC, anon, authenticated, service_role/,
  );
  assert.match(migration, /GRANT DELETE\s+ON TABLE public\.sales_transno_reservations TO service_role/);
  assert.doesNotMatch(migration, /GRANT DELETE\s*\(/);
  assert.match(migration, /auth_user_id uuid NOT NULL/);
  assert.match(
    migration,
    /WHERE transno = v_transno\s+AND auth_user_id = p_auth_user_id\s+RETURNING transno/,
  );
  assert.match(migration, /set_config\('app\.username', v_actor_name, true\)/);
  assert.match(migration, /INSERT INTO public\.sales \(transno, salesdate, custno, empno\)/);
});

test("Sales reservation release deletes only the authenticated user's unused number", () => {
  assert.match(
    migration,
    /DELETE FROM public\.sales_transno_reservations\s+WHERE transno = v_transno\s+AND auth_user_id = p_auth_user_id/,
  );
  assert.match(migration, /RETURN FOUND;/);
});

test("Sales reservations expire after one hour and are cleaned on the next reservation", () => {
  const start = migration.indexOf("FUNCTION public.reserve_sale_transno");
  const section = migration.slice(start, start + 1400);
  assert.match(
    section,
    /DELETE FROM public\.sales_transno_reservations\s+WHERE created_at < pg_catalog\.clock_timestamp\(\) - interval '1 hour'/,
  );
  assert.match(migration, /CREATE INDEX sales_transno_reservations_created_at_idx/);
});

test("Admin Sales list returns audit stamps while user results do not", () => {
  assert.match(
    migration,
    /RETURNS TABLE \([\s\S]*?is_deleted boolean,\s+stamp text/,
  );
  assert.match(migration, /sale\.is_deleted,\s+sale\.stamp/);
  assert.match(migration, /GRANT SELECT \(stamp\)\s+ON TABLE public\.sales TO service_role/);
});
