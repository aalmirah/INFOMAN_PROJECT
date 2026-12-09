BEGIN;

DO $preflight$
DECLARE
  v_stamp_definition text;
  v_audit_definition text;
BEGIN
  IF to_regclass('public.jobhistory') IS NULL THEN
    RAISE EXCEPTION 'Job History restore requires public.jobhistory';
  END IF;

  IF to_regprocedure(
    'public.mutate_jobhistory_with_actor(text, text, text, date, text, date, numeric, text, text)'
  ) IS NULL THEN
    RAISE EXCEPTION
      'Job History restore requires dev15_jobhistory_actor_mutations.sql to be applied first';
  END IF;

  IF to_regclass('public.jobhistory_active_empno_effdate_is_deleted_uq') IS NULL THEN
    RAISE EXCEPTION
      'Job History restore requires the active Employee and Effective Date unique index';
  END IF;

  IF to_regprocedure('public.audit_stamp(text)') IS NULL
     OR to_regprocedure('public.audit_user()') IS NULL
     OR to_regprocedure('public.trg_set_stamp()') IS NULL
     OR to_regprocedure('public.trg_audit_log()') IS NULL THEN
    RAISE EXCEPTION
      'Job History restore requires the existing actor-stamp and audit helpers';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger AS trigger_row
    JOIN pg_catalog.pg_proc AS trigger_function
      ON trigger_function.oid = trigger_row.tgfoid
    WHERE trigger_row.tgrelid = 'public.jobhistory'::regclass
      AND trigger_row.tgname = 'jobhistory_biu_stamp'
      AND NOT trigger_row.tgisinternal
      AND trigger_row.tgenabled IN ('O', 'A')
      AND trigger_function.proname = 'trg_set_stamp'
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger AS trigger_row
    JOIN pg_catalog.pg_proc AS trigger_function
      ON trigger_function.oid = trigger_row.tgfoid
    WHERE trigger_row.tgrelid = 'public.jobhistory'::regclass
      AND trigger_row.tgname = 'jobhistory_aiu_audit'
      AND NOT trigger_row.tgisinternal
      AND trigger_row.tgenabled IN ('O', 'A')
      AND trigger_function.proname = 'trg_audit_log'
  ) THEN
    RAISE EXCEPTION
      'Job History restore requires its existing stamp and audit triggers';
  END IF;

  v_stamp_definition := pg_catalog.pg_get_functiondef(
    'public.trg_set_stamp()'::regprocedure
  );
  v_audit_definition := pg_catalog.pg_get_functiondef(
    'public.trg_audit_log()'::regprocedure
  );
  IF v_stamp_definition NOT ILIKE '%OLD.is_deleted AND NOT NEW.is_deleted%'
     OR v_stamp_definition NOT ILIKE '%audit_stamp(''RESTORE'')%'
     OR v_audit_definition NOT ILIKE '%OLD.is_deleted AND NOT NEW.is_deleted%'
     OR v_audit_definition NOT ILIKE '%''RESTORE''%' THEN
    RAISE EXCEPTION
      'Job History restore requires the existing RESTORE stamp and audit behavior';
  END IF;
END;
$preflight$;

CREATE OR REPLACE FUNCTION public.restore_jobhistory_with_actor(
  p_empno text,
  p_source_jobcode text,
  p_source_effdate date,
  p_actor_name text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_empno text := NULLIF(pg_catalog.btrim(p_empno), '');
  v_jobcode text := NULLIF(pg_catalog.btrim(p_source_jobcode), '');
  v_actor_name text := NULLIF(pg_catalog.btrim(p_actor_name), '');
  v_rows integer;
BEGIN
  IF v_actor_name IS NULL
     OR pg_catalog.lower(v_actor_name) = 'authenticator'
     OR pg_catalog.char_length(v_actor_name) > 32 THEN
    RAISE EXCEPTION 'A verified Job History actor name is required.'
      USING ERRCODE = '22023';
  END IF;

  IF v_empno IS NULL
     OR pg_catalog.char_length(v_empno) > 5
     OR v_jobcode IS NULL
     OR pg_catalog.char_length(v_jobcode) > 4
     OR p_source_effdate IS NULL THEN
    RAISE EXCEPTION 'Valid source Job History keys are required.'
      USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.jobhistory
  WHERE empno = v_empno
    AND jobcode = v_jobcode
    AND effdate = p_source_effdate
    AND is_deleted = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

  UPDATE public.jobhistory
  SET is_deleted = false
  WHERE empno = v_empno
    AND jobcode = v_jobcode
    AND effdate = p_source_effdate
    AND is_deleted = true;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.restore_jobhistory_with_actor(
  text, text, date, text
) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon'
  ) THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.restore_jobhistory_with_actor(text, text, date, text) FROM anon';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated'
  ) THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.restore_jobhistory_with_actor(text, text, date, text) FROM authenticated';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role'
  ) THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.restore_jobhistory_with_actor(text, text, date, text) TO service_role';
  END IF;
END;
$grants$;

NOTIFY pgrst, 'reload schema';

COMMIT;
