BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.department') IS NULL THEN
    RAISE EXCEPTION 'Department actor mutations require public.department';
  END IF;
  IF to_regclass('public.audit_log') IS NULL THEN
    RAISE EXCEPTION 'Department actor mutations require public.audit_log';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('deptcode', 'character varying', 3::bigint, 'NO', NULL::text),
        ('deptname', 'character varying', 20::bigint, 'YES', NULL::text),
        ('is_deleted', 'boolean', NULL::bigint, 'NO', 'false'),
        ('stamp', 'character varying', 60::bigint, 'YES', NULL::text)
    ) AS expected(column_name, data_type, max_length, is_nullable, column_default)
    LEFT JOIN information_schema.columns AS actual
      ON actual.table_schema = 'public'
     AND actual.table_name = 'department'
     AND actual.column_name = expected.column_name
    WHERE actual.column_name IS NULL
       OR actual.data_type IS DISTINCT FROM expected.data_type
       OR actual.character_maximum_length IS DISTINCT FROM expected.max_length
       OR actual.is_nullable IS DISTINCT FROM expected.is_nullable
       OR actual.column_default IS DISTINCT FROM expected.column_default
  ) THEN
    RAISE EXCEPTION
      'Department actor mutations require deptcode varchar(3) NOT NULL, deptname varchar(20) NULL, is_deleted boolean NOT NULL DEFAULT false, and stamp varchar(60) NULL';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'department'
      AND column_name = 'status'
  ) THEN
    RAISE EXCEPTION 'public.department must use is_deleted, not status';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.department'::regclass
      AND contype = 'p'
      AND pg_catalog.pg_get_constraintdef(oid) = 'PRIMARY KEY (deptcode)'
  ) THEN
    RAISE EXCEPTION 'public.department requires deptcode as its primary key';
  END IF;

  IF to_regprocedure('public.audit_user()') IS NULL
     OR to_regprocedure('public.audit_stamp(text)') IS NULL THEN
    RAISE EXCEPTION
      'Department actor mutations require the existing audit_user() and audit_stamp(text) helpers';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('department_aiu_audit', 'trg_audit_log', 'AFTER INSERT OR UPDATE', 'ROW'),
        ('department_bd_block', 'trg_block_hard_delete', 'BEFORE DELETE', 'ROW'),
        ('department_biu_stamp', 'trg_set_stamp', 'BEFORE INSERT OR UPDATE', 'ROW'),
        ('department_bt_block', 'trg_block_hard_delete', 'BEFORE TRUNCATE', 'STATEMENT'),
        ('department_bu_check', 'trg_check_children', 'BEFORE UPDATE', 'ROW')
    ) AS expected(trigger_name, function_name, trigger_event, trigger_level)
    LEFT JOIN pg_catalog.pg_trigger AS actual
      ON actual.tgrelid = 'public.department'::regclass
     AND actual.tgname = expected.trigger_name
     AND NOT actual.tgisinternal
    LEFT JOIN pg_catalog.pg_proc AS trigger_function
      ON trigger_function.oid = actual.tgfoid
     AND trigger_function.pronamespace = 'public'::regnamespace
    WHERE actual.oid IS NULL
       OR actual.tgenabled NOT IN ('O', 'A')
       OR trigger_function.proname IS DISTINCT FROM expected.function_name
       OR pg_catalog.pg_get_triggerdef(actual.oid) NOT ILIKE
          '%' || expected.trigger_event || '%'
       OR pg_catalog.pg_get_triggerdef(actual.oid) NOT ILIKE
          '%FOR EACH ' || expected.trigger_level || '%'
       OR (
         expected.trigger_name = 'department_aiu_audit'
         AND pg_catalog.encode(actual.tgargs, 'hex') <> '64657074636f646500'
       )
  ) THEN
    RAISE EXCEPTION
      'Department actor mutations require the existing audit, hard-delete, stamp, and child-check triggers';
  END IF;
END;
$preflight$;

CREATE OR REPLACE FUNCTION public.mutate_department_with_actor(
  p_action text,
  p_deptcode text,
  p_deptname text,
  p_actor_name text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_action text := NULLIF(pg_catalog.btrim(p_action), '');
  v_deptcode text := NULLIF(pg_catalog.btrim(p_deptcode), '');
  v_deptname text := NULLIF(pg_catalog.btrim(p_deptname), '');
  v_actor_name text := NULLIF(pg_catalog.btrim(p_actor_name), '');
  v_rows integer;
BEGIN
  IF v_actor_name IS NULL OR pg_catalog.lower(v_actor_name) = 'authenticator' THEN
    RAISE EXCEPTION 'A verified Department actor name is required.'
      USING ERRCODE = '22023';
  END IF;
  IF v_action IS NULL OR v_action NOT IN ('add', 'edit', 'delete', 'restore') THEN
    RAISE EXCEPTION 'Unsupported Department mutation.'
      USING ERRCODE = '22023';
  END IF;
  IF v_deptcode IS NULL OR pg_catalog.char_length(v_deptcode) > 3 THEN
    RAISE EXCEPTION 'Invalid Department Code.'
      USING ERRCODE = '22023';
  END IF;
  IF v_action IN ('add', 'edit') AND (
    v_deptname IS NULL OR pg_catalog.char_length(v_deptname) > 20
  ) THEN
    RAISE EXCEPTION 'Invalid Department Name.'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

  IF v_action = 'add' THEN
    INSERT INTO public.department (deptcode, deptname, is_deleted)
    VALUES (v_deptcode, v_deptname, false);
    RETURN true;
  ELSIF v_action = 'edit' THEN
    UPDATE public.department
    SET deptname = v_deptname
    WHERE deptcode = v_deptcode AND is_deleted = false;
  ELSE
    UPDATE public.department
    SET is_deleted = (v_action = 'delete')
    WHERE deptcode = v_deptcode
      AND is_deleted = (v_action = 'restore');
  END IF;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.mutate_department_with_actor(text, text, text, text)
  FROM PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.department FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.mutate_department_with_actor(text, text, text, text) FROM anon';
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.department FROM anon';
    EXECUTE 'REVOKE INSERT (deptcode, deptname, is_deleted, stamp), UPDATE (deptcode, deptname, is_deleted, stamp) ON TABLE public.department FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.mutate_department_with_actor(text, text, text, text) FROM authenticated';
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.department FROM authenticated';
    EXECUTE 'REVOKE INSERT (deptcode, deptname, is_deleted, stamp), UPDATE (deptcode, deptname, is_deleted, stamp) ON TABLE public.department FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'REVOKE INSERT, UPDATE ON TABLE public.department FROM service_role';
    EXECUTE 'REVOKE INSERT (deptcode, deptname, is_deleted, stamp), UPDATE (deptcode, deptname, is_deleted, stamp) ON TABLE public.department FROM service_role';
    EXECUTE 'GRANT SELECT ON TABLE public.department TO service_role';
    EXECUTE 'GRANT INSERT (deptcode, deptname, is_deleted) ON TABLE public.department TO service_role';
    EXECUTE 'GRANT UPDATE (deptname, is_deleted) ON TABLE public.department TO service_role';
    EXECUTE 'REVOKE DELETE, TRUNCATE ON TABLE public.department FROM service_role';
    EXECUTE 'GRANT INSERT ON TABLE public.audit_log TO service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.mutate_department_with_actor(text, text, text, text) TO service_role';
  END IF;
END;
$grants$;

NOTIFY pgrst, 'reload schema';

COMMIT;
