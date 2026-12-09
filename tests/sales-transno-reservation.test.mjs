import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const migration = fs.readFileSync(
  fileURLToPath(new URL(
    "../supabase/migration/dev18_sales_transno_reservation_reuse.sql",
    import.meta.url,
  )),
  "utf8",
);

function functionDefinition(name) {
  const start = migration.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`);
  assert.notEqual(start, -1, `Missing function ${name}`);
  const end = migration.indexOf("$function$;", start);
  assert.ok(end > start, `Missing function terminator for ${name}`);
  return migration.slice(start, end);
}

test("Reservation follow-up migration is transactional and keeps service_role-only RPC access", () => {
  assert.match(migration, /^BEGIN;/);
  assert.match(migration, /COMMIT;\s*$/);
  for (const name of [
    "reserve_sale_transno",
    "release_sale_transno",
    "mutate_sale_with_actor",
  ]) {
    const functionSql = functionDefinition(name);
    assert.match(functionSql, /SECURITY INVOKER/);
    assert.match(
      migration,
      new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([\\s\\S]*?FROM PUBLIC, anon, authenticated`),
    );
    assert.match(
      migration,
      new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\([\\s\\S]*?TO service_role`),
    );
  }
});

test("Reservation RPC reuses a user's active reservation and allocates under a database lock without nextval", () => {
  const reserve = functionDefinition("reserve_sale_transno");
  assert.match(reserve, /pg_catalog\.pg_advisory_xact_lock\(1947392201, 1\)/);
  assert.doesNotMatch(reserve, /\bnextval\s*\(/i);
  assert.match(
    reserve,
    /DELETE FROM public\.sales_transno_reservations\s+WHERE created_at <[\s\S]*?interval '1 hour'/,
  );
  assert.match(
    reserve,
    /SELECT reservation\.transno[\s\S]*?WHERE reservation\.auth_user_id = p_auth_user_id[\s\S]*?IF FOUND THEN\s+RETURN v_transno/,
  );
  assert.match(
    reserve,
    /SELECT COALESCE\(MAX\(substring\(transno FROM 3\)::bigint\), 0\)\s+INTO v_next\s+FROM public\.sales\s+WHERE transno ~ '\^TR\[0-9\]\{6\}\$';\s+v_next := v_next \+ 1;/,
  );
  assert.match(
    reserve,
    /FROM public\.sales\s+WHERE transno = v_transno/,
  );
  assert.match(
    reserve,
    /FROM public\.sales_transno_reservations\s+WHERE transno = v_transno/,
  );
  assert.match(
    reserve,
    /INSERT INTO public\.sales_transno_reservations \(transno, auth_user_id\)/,
  );
});

test("New reservations advance from the highest saved number without filling historical gaps", () => {
  const reserve = functionDefinition("reserve_sale_transno");
  assert.match(
    reserve,
    /SELECT COALESCE\(MAX\(substring\(transno FROM 3\)::bigint\), 0\)[\s\S]*?FROM public\.sales/,
  );
  assert.match(reserve, /v_next := v_next \+ 1/);
  assert.doesNotMatch(reserve, /row_number|expected_number/i);

  const nextAfterHighestSaved = (savedNumbers) => {
    const highestSaved = Math.max(
      0,
      ...savedNumbers.map((transNo) => Number(transNo.slice(2))),
    );
    return `TR${String(highestSaved + 1).padStart(6, "0")}`;
  };
  assert.equal(nextAfterHighestSaved(["TR000124"]), "TR000125");
  assert.equal(
    nextAfterHighestSaved(["TR000123", "TR000125"]),
    "TR000126",
  );
});

test("Release and successful sale mutations share the allocator lock", () => {
  const release = functionDefinition("release_sale_transno");
  const mutation = functionDefinition("mutate_sale_with_actor");
  const lock = /pg_catalog\.pg_advisory_xact_lock\(1947392201, 1\)/;
  assert.match(release, lock);
  assert.match(
    release,
    /DELETE FROM public\.sales_transno_reservations\s+WHERE transno = v_transno\s+AND auth_user_id = p_auth_user_id/,
  );
  assert.match(mutation, lock);
  assert.match(
    mutation,
    /DELETE FROM public\.sales_transno_reservations[\s\S]*?AND auth_user_id = p_auth_user_id[\s\S]*?INSERT INTO public\.sales \(transno, salesdate, custno, empno\)/,
  );
  assert.match(mutation, /set_config\('app\.username', v_actor_name, true\)/);
});
