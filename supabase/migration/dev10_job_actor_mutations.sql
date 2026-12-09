BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.job') IS NULL THEN
    RAISE EXCEPTION 'Job actor mutations require public.job';
  END IF;
  IF to_regclass('public.jobhistory') IS NULL THEN
    RAISE EXCEPTION 'Job actor mutations require public.jobhistory';
  END IF;
  IF to_regclass('public.audit_log') IS NULL THEN
    RAISE EXCEPTION 'Job actor mutations require public.audit_log';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('jobcode', 'character varying', 4::bigint, 'NO', NULL::text),
        ('jobdesc', 'character varying', 20::bigint, 'YES', NULL::text),
        ('is_deleted', 'boolean', NULL::bigint, 'NO', 'false'),
        ('stamp', 'character varying', 60::bigint, 'YES', NULL::text)
    ) AS expected(column_name, data_type, max_length, is_nullable, column_default)
    LEFT JOIN information_schema.columns AS actual
      ON actual.table_schema = 'public'
     AND actual.table_name = 'job'
     AND actual.column_name = expected.column_name
    WHERE actual.column_name IS NULL
       OR actual.data_type IS DISTINCT FROM expected.data_type
       OR actual.character_maximum_length IS DISTINCT FROM expected.max_length
       OR actual.is_nullable IS DISTINCT FROM expected.is_nullable
       OR actual.column_default IS DISTINCT FROM expected.column_default
  ) THEN
    RAISE EXCEPTION
      'Job actor mutations require jobcode varchar(4) NOT NULL, jobdesc varchar(20) NULL, is_deleted boolean NOT NULL DEFAULT false, and stamp varchar(60) NULL';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'job'
      AND column_name = 'status'
  ) THEN
    RAISE EXCEPTION 'public.job must use is_deleted, not status';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.job'::regclass
      AND contype = 'p'
      AND pg_catalog.pg_get_constraintdef(oid) = 'PRIMARY KEY (jobcode)'
  ) THEN
    RAISE EXCEPTION 'public.job requires jobcode as its primary key';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.jobhistory'::regclass
      AND confrelid = 'public.job'::regclass
      AND contype = 'f'
      AND confdeltype = 'a'
      AND pg_catalog.pg_get_constraintdef(oid) =
        'FOREIGN KEY (jobcode) REFERENCES job(jobcode)'
  ) THEN
    RAISE EXCEPTION
      'Job actor mutations require the existing Job History foreign key with its current delete behavior';
  END IF;

  IF to_regprocedure('public.audit_user()') IS NULL
     OR to_regprocedure('public.audit_stamp(text)') IS NULL THEN
    RAISE EXCEPTION
      'Job actor mutations require the existing audit_user() and audit_stamp(text) helpers';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('job_aiu_audit', 'trg_audit_log', 'AFTER INSERT OR UPDATE', 'ROW'),
        ('job_bd_block', 'trg_block_hard_delete', 'BEFORE DELETE', 'ROW'),
        ('job_biu_stamp', 'trg_set_stamp', 'BEFORE INSERT OR UPDATE', 'ROW'),
        ('job_bt_block', 'trg_block_hard_delete', 'BEFORE TRUNCATE', 'STATEMENT'),
        ('job_bu_check', 'trg_check_children', 'BEFORE UPDATE', 'ROW')
    ) AS expected(trigger_name, function_name, trigger_event, trigger_level)
    LEFT JOIN pg_catalog.pg_trigger AS actual
      ON actual.tgrelid = 'public.job'::regclass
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
         expected.trigger_name = 'job_aiu_audit'
         AND pg_catalog.encode(actual.tgargs, 'hex') <> '6a6f62636f646500'
       )
  ) THEN
    RAISE EXCEPTION
      'Job actor mutations require the existing audit, hard-delete, stamp, and child-check triggers';
  END IF;
END;
$preflight$;

CREATE OR REPLACE FUNCTION public.mutate_job_with_actor(
  p_action text,
  p_jobcode text,
  p_jobdesc text,
  p_actor_name text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_action text := NULLIF(pg_catalog.btrim(p_action), '');
  v_jobcode text := NULLIF(pg_catalog.btrim(p_jobcode), '');
  v_jobdesc text := NULLIF(pg_catalog.btrim(p_jobdesc), '');
  v_actor_name text := NULLIF(pg_catalog.btrim(p_actor_name), '');
  v_rows integer;
BEGIN
  IF v_actor_name IS NULL
     OR pg_catalog.lower(v_actor_name) = 'authenticator'
     OR pg_catalog.char_length(v_actor_name) > 32 THEN
    RAISE EXCEPTION 'A verified Job actor name is required.'
      USING ERRCODE = '22023';
  END IF;
  IF v_action IS NULL OR v_action NOT IN ('add', 'edit', 'delete', 'restore') THEN
    RAISE EXCEPTION 'Unsupported Job mutation.'
      USING ERRCODE = '22023';
  END IF;
  IF v_jobcode IS NULL OR pg_catalog.char_length(v_jobcode) > 4 THEN
    RAISE EXCEPTION 'Invalid Job Code.'
      USING ERRCODE = '22023';
  END IF;
  IF v_action IN ('add', 'edit') AND (
    v_jobdesc IS NULL OR pg_catalog.char_length(v_jobdesc) > 20
  ) THEN
    RAISE EXCEPTION 'Invalid Job Description.'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

  IF v_action = 'add' THEN
    INSERT INTO public.job (jobcode, jobdesc, is_deleted)
    VALUES (v_jobcode, v_jobdesc, false);
    RETURN true;
  ELSIF v_action = 'edit' THEN
    UPDATE public.job
    SET jobdesc = v_jobdesc
    WHERE jobcode = v_jobcode AND is_deleted = false;
  ELSE
    UPDATE public.job
    SET is_deleted = (v_action = 'delete')
    WHERE jobcode = v_jobcode
      AND is_deleted = (v_action = 'restore');
  END IF;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.mutate_job_with_actor(text, text, text, text)
  FROM PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.job FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.mutate_job_with_actor(text, text, text, text) FROM anon';
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.job FROM anon';
    EXECUTE 'REVOKE INSERT (jobcode, jobdesc, is_deleted, stamp), UPDATE (jobcode, jobdesc, is_deleted, stamp) ON TABLE public.job FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.mutate_job_with_actor(text, text, text, text) FROM authenticated';
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.job FROM authenticated';
    EXECUTE 'REVOKE INSERT (jobcode, jobdesc, is_deleted, stamp), UPDATE (jobcode, jobdesc, is_deleted, stamp) ON TABLE public.job FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'REVOKE INSERT, UPDATE ON TABLE public.job FROM service_role';
    EXECUTE 'REVOKE INSERT (jobcode, jobdesc, is_deleted, stamp), UPDATE (jobcode, jobdesc, is_deleted, stamp) ON TABLE public.job FROM service_role';
    EXECUTE 'GRANT SELECT ON TABLE public.job TO service_role';
    EXECUTE 'GRANT INSERT (jobcode, jobdesc, is_deleted) ON TABLE public.job TO service_role';
    EXECUTE 'GRANT UPDATE (jobdesc, is_deleted) ON TABLE public.job TO service_role';
    EXECUTE 'REVOKE DELETE, TRUNCATE ON TABLE public.job FROM service_role';
    EXECUTE 'GRANT INSERT ON TABLE public.audit_log TO service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.mutate_job_with_actor(text, text, text, text) TO service_role';
  END IF;
END;
$grants$;

NOTIFY pgrst, 'reload schema';

COMMIT;
