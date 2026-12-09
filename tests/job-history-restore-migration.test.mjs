import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const migration = fs.readFileSync(
  fileURLToPath(new URL("../supabase/migration/dev16_jobhistory_restore.sql", import.meta.url)),
  "utf8",
);
const mutationMigration = fs.readFileSync(
  fileURLToPath(new URL("../supabase/migration/dev15_jobhistory_actor_mutations.sql", import.meta.url)),
  "utf8",
);

test("restore migration requires the existing Job History uniqueness and audit foundation", () => {
  assert.match(migration, /mutate_jobhistory_with_actor\(text, text, text, date, text, date, numeric, text, text\)/);
  assert.match(migration, /jobhistory_active_empno_effdate_is_deleted_uq/);
  assert.match(migration, /jobhistory_biu_stamp/);
  assert.match(migration, /jobhistory_aiu_audit/);
  assert.match(migration, /OLD\.is_deleted AND NOT NEW\.is_deleted/);
  assert.match(migration, /audit_stamp\(''RESTORE''\)/);
  assert.match(mutationMigration, /CREATE UNIQUE INDEX jobhistory_active_empno_effdate_is_deleted_uq[\s\S]*?ON public\.jobhistory \(empno, effdate\)[\s\S]*?WHERE is_deleted = false/);
});

test("restore RPC retains record data, stamps the verified actor, and relies on existing audit triggers", () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.restore_jobhistory_with_actor\([\s\S]*?p_actor_name text[\s\S]*?SECURITY INVOKER/);
  assert.match(migration, /PERFORM pg_catalog\.set_config\('app\.username', v_actor_name, true\);[\s\S]*?UPDATE public\.jobhistory\s+SET is_deleted = false/);
  assert.match(migration, /WHERE empno = v_empno[\s\S]*?AND jobcode = v_jobcode[\s\S]*?AND effdate = p_source_effdate[\s\S]*?AND is_deleted = true/);
  assert.doesNotMatch(migration, /DELETE\s+FROM\s+public\.jobhistory/i);
  assert.doesNotMatch(migration, /SET\s+(?:empno|jobcode|effdate|salary|deptcode)\s*=/i);
});

test("restore RPC is executable only by service_role", () => {
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.restore_jobhistory_with_actor[\s\S]*?FROM PUBLIC/);
  assert.match(migration, /FROM anon/);
  assert.match(migration, /FROM authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.restore_jobhistory_with_actor[\s\S]*?TO service_role/);
});
