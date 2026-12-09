-- Read-only catalog checks for DEV03 Payment Recording on the MAIN database.
-- Run only while connected to the intended MAIN Supabase project.

-- 1. Legacy Payment columns. The expected stamp is nullable varchar(60).
WITH expected(
  column_name, data_type, max_length, numeric_precision, numeric_scale, is_nullable
) AS (
  VALUES
    ('orno', 'character varying', 8::integer, NULL::integer, NULL::integer, 'NO'::text),
    ('paydate', 'date', NULL::integer, NULL::integer, NULL::integer, 'YES'::text),
    ('amount', 'numeric', NULL::integer, 10::integer, 2::integer, 'YES'::text),
    ('transno', 'character varying', 8::integer, NULL::integer, NULL::integer, 'YES'::text),
    ('is_deleted', 'boolean', NULL::integer, NULL::integer, NULL::integer, 'NO'::text),
    ('stamp', 'character varying', 60::integer, NULL::integer, NULL::integer, 'YES'::text)
)
SELECT
  expected.column_name,
  expected.data_type AS expected_data_type,
  expected.max_length AS expected_character_length,
  expected.numeric_precision AS expected_numeric_precision,
  expected.numeric_scale AS expected_numeric_scale,
  expected.is_nullable AS expected_nullable,
  actual.data_type AS actual_data_type,
  actual.udt_name AS actual_underlying_type,
  actual.character_maximum_length AS actual_character_length,
  actual.numeric_precision AS actual_numeric_precision,
  actual.numeric_scale AS actual_numeric_scale,
  actual.is_nullable AS actual_nullable,
  actual.column_default,
  COALESCE(
    actual.column_name IS NOT NULL
    AND actual.data_type = expected.data_type
    AND actual.character_maximum_length IS NOT DISTINCT FROM expected.max_length
    AND actual.numeric_precision IS NOT DISTINCT FROM expected.numeric_precision
    AND actual.numeric_scale IS NOT DISTINCT FROM expected.numeric_scale
    AND actual.is_nullable = expected.is_nullable,
    false
  ) AS matches_legacy
FROM expected
LEFT JOIN information_schema.columns AS actual
  ON actual.table_schema = 'public'
 AND actual.table_name = 'payment'
 AND actual.column_name = expected.column_name
ORDER BY expected.column_name;

-- 2. Payment primary key and foreign keys.
SELECT
  constraint_row.conname AS constraint_name,
  CASE constraint_row.contype
    WHEN 'p' THEN 'PRIMARY KEY'
    WHEN 'f' THEN 'FOREIGN KEY'
    ELSE constraint_row.contype::text
  END AS constraint_type,
  pg_catalog.pg_get_constraintdef(constraint_row.oid, true) AS definition,
  constraint_row.convalidated AS is_validated,
  CASE constraint_row.confdeltype
    WHEN 'a' THEN 'NO ACTION'
    WHEN 'r' THEN 'RESTRICT'
    WHEN 'c' THEN 'CASCADE'
    WHEN 'n' THEN 'SET NULL'
    WHEN 'd' THEN 'SET DEFAULT'
    ELSE NULL
  END AS foreign_key_delete_action
FROM pg_catalog.pg_constraint AS constraint_row
WHERE constraint_row.conrelid = pg_catalog.to_regclass('public.payment')
  AND constraint_row.contype IN ('p', 'f')
ORDER BY constraint_type, constraint_name;

-- 3. Expected Payment triggers, their functions, and enabled state.
WITH expected(trigger_name, function_name, event_text) AS (
  VALUES
    ('payment_bu_check', 'trg_check_children', 'BEFORE UPDATE'),
    ('payment_biu_stamp', 'trg_set_stamp', 'BEFORE INSERT OR UPDATE'),
    ('payment_aiu_audit', 'trg_audit_log', 'AFTER INSERT OR UPDATE'),
    ('payment_bd_block', 'trg_block_hard_delete', 'BEFORE DELETE'),
    ('payment_bt_block', 'trg_block_hard_delete', 'BEFORE TRUNCATE')
)
SELECT
  expected.trigger_name,
  trigger_row.tgname IS NOT NULL AS trigger_exists,
  trigger_row.tgenabled AS enabled_code,
  trigger_row.tgenabled IN ('O', 'A') AS enabled_for_origin,
  expected.function_name AS expected_function,
  function_row.proname AS actual_function,
  pg_catalog.pg_get_triggerdef(trigger_row.oid, true) AS trigger_definition,
  COALESCE(
    function_row.proname = expected.function_name
    AND pg_catalog.pg_get_triggerdef(trigger_row.oid, true)
      ILIKE '%' || expected.event_text || '%',
    false
  ) AS matches_expected
FROM expected
LEFT JOIN pg_catalog.pg_trigger AS trigger_row
  ON trigger_row.tgrelid = pg_catalog.to_regclass('public.payment')
 AND trigger_row.tgname = expected.trigger_name
 AND NOT trigger_row.tgisinternal
LEFT JOIN pg_catalog.pg_proc AS function_row
  ON function_row.oid = trigger_row.tgfoid
 AND function_row.pronamespace = 'public'::regnamespace
ORDER BY expected.trigger_name;

-- 4. All non-internal Payment triggers, including any unexpected triggers.
SELECT
  trigger_row.tgname AS trigger_name,
  trigger_row.tgenabled AS enabled_code,
  trigger_row.tgenabled IN ('O', 'A') AS enabled_for_origin,
  namespace_row.nspname AS function_schema,
  function_row.proname AS function_name,
  pg_catalog.pg_get_triggerdef(trigger_row.oid, true) AS trigger_definition
FROM pg_catalog.pg_trigger AS trigger_row
JOIN pg_catalog.pg_proc AS function_row
  ON function_row.oid = trigger_row.tgfoid
JOIN pg_catalog.pg_namespace AS namespace_row
  ON namespace_row.oid = function_row.pronamespace
WHERE trigger_row.tgrelid = pg_catalog.to_regclass('public.payment')
  AND NOT trigger_row.tgisinternal
ORDER BY trigger_row.tgname;

-- 5. Hard-delete protection function definition.
SELECT
  pg_catalog.to_regprocedure('public.trg_block_hard_delete()') IS NOT NULL
    AS function_exists,
  CASE
    WHEN pg_catalog.to_regprocedure('public.trg_block_hard_delete()') IS NOT NULL
    THEN pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure('public.trg_block_hard_delete()')
    )
    ELSE NULL
  END AS function_definition,
  CASE
    WHEN pg_catalog.to_regprocedure('public.trg_block_hard_delete()') IS NOT NULL
    THEN pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure('public.trg_block_hard_delete()')
    ) ILIKE '%RAISE EXCEPTION%'
    ELSE false
  END AS contains_exception_guard;

-- 6. Required audit and Sales Total function dependencies.
WITH expected(label, signature) AS (
  VALUES
    ('Audit stamp helper', 'public.audit_stamp(text)'),
    ('Stamp trigger function', 'public.trg_set_stamp()'),
    ('Audit trigger function', 'public.trg_audit_log()'),
    ('Child-check trigger function', 'public.trg_check_children()'),
    ('Hard-delete trigger function', 'public.trg_block_hard_delete()'),
    ('Sales Total dependency', 'public.salesdetail_list_with_totals(text,text,boolean)')
)
SELECT
  expected.label,
  expected.signature,
  function_row.oid IS NOT NULL AS function_exists,
  function_row.prosecdef AS is_security_definer,
  function_row.provolatile AS volatility
FROM expected
LEFT JOIN pg_catalog.pg_proc AS function_row
  ON function_row.oid = pg_catalog.to_regprocedure(expected.signature)
ORDER BY expected.label;

-- 7. RPC existence and effective EXECUTE privileges.
-- DEV21 Payment RPCs may be absent before the migration is applied.
WITH expected(label, signature) AS (
  VALUES
    ('Sales Total dependency', 'public.salesdetail_list_with_totals(text,text,boolean)'),
    ('DEV21 Payment list RPC', 'public.salespayment_list_with_totals(text,text,boolean)'),
    ('DEV21 Payment mutation RPC', 'public.mutate_payment_with_actor(text,text,text,date,numeric,text)')
),
roles(role_name) AS (
  VALUES ('service_role'), ('anon'), ('authenticated')
)
SELECT
  expected.label,
  expected.signature,
  roles.role_name,
  pg_catalog.to_regprocedure(expected.signature) IS NOT NULL AS function_exists,
  pg_catalog.to_regrole(roles.role_name) IS NOT NULL AS role_exists,
  CASE
    WHEN pg_catalog.to_regprocedure(expected.signature) IS NULL
      OR pg_catalog.to_regrole(roles.role_name) IS NULL
    THEN NULL
    ELSE pg_catalog.has_function_privilege(
      roles.role_name,
      expected.signature,
      'EXECUTE'
    )
  END AS can_execute
FROM expected
CROSS JOIN roles
ORDER BY expected.label, roles.role_name;

-- 8. Effective table-level Payment privileges.
WITH roles(role_name) AS (
  VALUES ('service_role'), ('anon'), ('authenticated')
)
SELECT
  roles.role_name,
  CASE
    WHEN pg_catalog.to_regrole(roles.role_name) IS NULL
      OR pg_catalog.to_regclass('public.payment') IS NULL
    THEN NULL
    ELSE pg_catalog.has_table_privilege(roles.role_name, 'public.payment', 'SELECT')
  END AS table_select,
  CASE
    WHEN pg_catalog.to_regrole(roles.role_name) IS NULL
      OR pg_catalog.to_regclass('public.payment') IS NULL
    THEN NULL
    ELSE pg_catalog.has_table_privilege(roles.role_name, 'public.payment', 'INSERT')
  END AS table_insert,
  CASE
    WHEN pg_catalog.to_regrole(roles.role_name) IS NULL
      OR pg_catalog.to_regclass('public.payment') IS NULL
    THEN NULL
    ELSE pg_catalog.has_table_privilege(roles.role_name, 'public.payment', 'UPDATE')
  END AS table_update,
  CASE
    WHEN pg_catalog.to_regrole(roles.role_name) IS NULL
      OR pg_catalog.to_regclass('public.payment') IS NULL
    THEN NULL
    ELSE pg_catalog.has_table_privilege(roles.role_name, 'public.payment', 'DELETE')
  END AS table_delete,
  CASE
    WHEN pg_catalog.to_regrole(roles.role_name) IS NULL
      OR pg_catalog.to_regclass('public.payment') IS NULL
    THEN NULL
    ELSE pg_catalog.has_table_privilege(roles.role_name, 'public.payment', 'TRUNCATE')
  END AS table_truncate
FROM roles
ORDER BY roles.role_name;

-- 9. Effective Payment column privileges.
WITH roles(role_name) AS (
  VALUES ('service_role'), ('anon'), ('authenticated')
),
payment_columns(column_name) AS (
  VALUES ('orno'), ('paydate'), ('amount'), ('transno'), ('is_deleted'), ('stamp')
)
SELECT
  roles.role_name,
  payment_columns.column_name,
  CASE
    WHEN pg_catalog.to_regrole(roles.role_name) IS NULL
      OR pg_catalog.to_regclass('public.payment') IS NULL
    THEN NULL
    ELSE pg_catalog.has_column_privilege(
      roles.role_name, 'public.payment', payment_columns.column_name, 'SELECT'
    )
  END AS can_select,
  CASE
    WHEN pg_catalog.to_regrole(roles.role_name) IS NULL
      OR pg_catalog.to_regclass('public.payment') IS NULL
    THEN NULL
    ELSE pg_catalog.has_column_privilege(
      roles.role_name, 'public.payment', payment_columns.column_name, 'INSERT'
    )
  END AS can_insert,
  CASE
    WHEN pg_catalog.to_regrole(roles.role_name) IS NULL
      OR pg_catalog.to_regclass('public.payment') IS NULL
    THEN NULL
    ELSE pg_catalog.has_column_privilege(
      roles.role_name, 'public.payment', payment_columns.column_name, 'UPDATE'
    )
  END AS can_update
FROM roles
CROSS JOIN payment_columns
ORDER BY roles.role_name, payment_columns.column_name;

-- 10. Required service_role reads for the Sales Total dependency.
WITH required_columns(table_name, column_name) AS (
  VALUES
    ('sales', 'transno'),
    ('sales', 'salesdate'),
    ('sales', 'custno'),
    ('sales', 'empno'),
    ('sales', 'is_deleted'),
    ('salesdetail', 'transno'),
    ('salesdetail', 'prodcode'),
    ('salesdetail', 'quantity'),
    ('salesdetail', 'is_deleted'),
    ('salesdetail', 'stamp'),
    ('customer', 'custno'),
    ('customer', 'custname'),
    ('employee', 'empno'),
    ('employee', 'firstname'),
    ('employee', 'lastname'),
    ('product', 'prodcode'),
    ('product', 'description'),
    ('pricehist', 'prodcode'),
    ('pricehist', 'effdate'),
    ('pricehist', 'unitprice'),
    ('pricehist', 'is_deleted')
)
SELECT
  required_columns.table_name,
  required_columns.column_name,
  CASE
    WHEN pg_catalog.to_regrole('service_role') IS NULL
      OR pg_catalog.to_regclass(
        'public.' || pg_catalog.quote_ident(required_columns.table_name)
      ) IS NULL
    THEN NULL
    ELSE pg_catalog.has_column_privilege(
      'service_role',
      'public.' || pg_catalog.quote_ident(required_columns.table_name),
      required_columns.column_name,
      'SELECT'
    )
  END AS service_role_can_select
FROM required_columns
ORDER BY required_columns.table_name, required_columns.column_name;

-- 11. Audit log write privilege used by the Payment audit trigger.
SELECT
  pg_catalog.to_regrole('service_role') IS NOT NULL AS role_exists,
  pg_catalog.to_regclass('public.audit_log') IS NOT NULL AS audit_table_exists,
  CASE
    WHEN pg_catalog.to_regrole('service_role') IS NULL
      OR pg_catalog.to_regclass('public.audit_log') IS NULL
    THEN NULL
    ELSE pg_catalog.has_table_privilege('service_role', 'public.audit_log', 'INSERT')
  END AS service_role_can_insert_audit;
