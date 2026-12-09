import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const migration = fs.readFileSync(
  fileURLToPath(new URL("../supabase/migration/dev14_employee_actor_mutations.sql", import.meta.url)),
  "utf8",
);

test("Employee mutation migration retains records and performs actor-stamped state transitions", () => {
  assert.match(migration, /v_action NOT IN \('add', 'edit', 'delete', 'restore', 'sepdate'\)/);
  assert.match(
    migration,
    /SET is_deleted = \(v_action = 'delete'\)[\s\S]*?AND is_deleted = \(v_action = 'restore'\)/,
  );
  assert.match(
    migration,
    /WHEN \(NOT \(NEW\.is_deleted AND NOT OLD\.is_deleted\)\)[\s\S]*?EXECUTE FUNCTION public\.trg_check_children\(\)/,
  );
  assert.match(migration, /OLD\.is_deleted AND NEW\.is_deleted[\s\S]*?audit_stamp\('DELETE'\)/);
  assert.match(migration, /OLD\.is_deleted AND NOT NEW\.is_deleted[\s\S]*?audit_stamp\('RESTORE'\)/);
  assert.doesNotMatch(migration, /DELETE\s+FROM\s+public\.employee/i);
});

test("Employee separation-date mutation locks and validates hire date without changing status", () => {
  assert.match(
    migration,
    /SELECT hiredate INTO v_hiredate\s+FROM public\.employee\s+WHERE empno = v_empno\s+FOR UPDATE;/,
  );
  assert.match(
    migration,
    /IF p_sepdate IS NOT NULL\s+AND \(v_hiredate IS NULL OR p_sepdate < v_hiredate\) THEN/,
  );
  assert.match(
    migration,
    /IF v_action = 'sepdate' THEN[\s\S]*?UPDATE public\.employee\s+SET sepdate = p_sepdate\s+WHERE empno = v_empno;/,
  );
});

test("Employee mutation RPC remains unavailable to public roles and cannot hard-delete employees", () => {
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.mutate_employee_with_actor/);
  assert.match(migration, /FROM anon/);
  assert.match(migration, /FROM authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.mutate_employee_with_actor[\s\S]*?TO service_role/);
  assert.match(migration, /REVOKE DELETE, TRUNCATE ON TABLE public\.employee FROM service_role/);
});
