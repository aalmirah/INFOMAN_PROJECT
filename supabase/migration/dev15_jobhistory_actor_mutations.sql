BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.jobhistory') IS NULL THEN
    RAISE EXCEPTION 'Job History actor mutations require public.jobhistory';
  END IF;
  IF to_regclass('public.employee') IS NULL
     OR to_regclass('public.job') IS NULL
     OR to_regclass('public.department') IS NULL THEN
    RAISE EXCEPTION
      'Job History actor mutations require the existing Employee, Job, and Department tables';
  END IF;
  IF to_regclass('public.audit_log') IS NULL THEN
    RAISE EXCEPTION 'Job History actor mutations require public.audit_log';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('empno', 'character varying', 5::integer, NULL::integer, NULL::integer, 'NO', NULL::text),
        ('jobcode', 'character varying', 4::integer, NULL::integer, NULL::integer, 'NO', NULL::text),
        ('effdate', 'date', NULL::integer, NULL::integer, NULL::integer, 'NO', NULL::text),
        ('salary', 'numeric', NULL::integer, 10::integer, 2::integer, 'YES', NULL::text),
        ('deptcode', 'character varying', 4::integer, NULL::integer, NULL::integer, 'YES', NULL::text),
        ('is_deleted', 'boolean', NULL::integer, NULL::integer, NULL::integer, 'NO', 'false'::text),
        ('stamp', 'character varying', 60::integer, NULL::integer, NULL::integer, 'YES', NULL::text)
    ) AS expected(
      column_name, data_type, max_length, numeric_precision, numeric_scale,
      is_nullable, column_default
    )
    LEFT JOIN information_schema.columns AS actual
      ON actual.table_schema = 'public'
     AND actual.table_name = 'jobhistory'
     AND actual.column_name = expected.column_name
    WHERE actual.column_name IS NULL
       OR actual.data_type IS DISTINCT FROM expected.data_type
       OR actual.character_maximum_length IS DISTINCT FROM expected.max_length
       OR actual.numeric_precision IS DISTINCT FROM expected.numeric_precision
       OR actual.numeric_scale IS DISTINCT FROM expected.numeric_scale
       OR actual.is_nullable IS DISTINCT FROM expected.is_nullable
       OR actual.column_default IS DISTINCT FROM expected.column_default
  ) THEN
    RAISE EXCEPTION
      'Job History actor mutations require the legacy jobhistory columns, is_deleted, and stamp from the application schema';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'jobhistory'
      AND column_name = 'status'
  ) THEN
    RAISE EXCEPTION 'public.jobhistory must use is_deleted, not status';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.jobhistory'::regclass
      AND contype = 'p'
      AND pg_catalog.pg_get_constraintdef(oid) =
        'PRIMARY KEY (empno, jobcode, effdate)'
  ) THEN
    RAISE EXCEPTION
      'public.jobhistory requires PRIMARY KEY (empno, jobcode, effdate)';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.jobhistory'::regclass
      AND confrelid = 'public.employee'::regclass
      AND contype = 'f'
      AND pg_catalog.pg_get_constraintdef(oid) =
        'FOREIGN KEY (empno) REFERENCES employee(empno)'
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.jobhistory'::regclass
      AND confrelid = 'public.job'::regclass
      AND contype = 'f'
      AND pg_catalog.pg_get_constraintdef(oid) =
        'FOREIGN KEY (jobcode) REFERENCES job(jobcode)'
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.jobhistory'::regclass
      AND confrelid = 'public.department'::regclass
      AND contype = 'f'
      AND pg_catalog.pg_get_constraintdef(oid) =
        'FOREIGN KEY (deptcode) REFERENCES department(deptcode)'
  ) THEN
    RAISE EXCEPTION
      'Job History actor mutations require the existing Employee, Job, and Department foreign keys';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.jobhistory'::regclass
      AND contype = 'c'
      AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%salary%'
      AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%>= 0%'
  ) THEN
    RAISE EXCEPTION
      'Job History actor mutations require the existing nonnegative Salary constraint';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('employee', 'empno', 'character varying', 5::integer),
        ('job', 'jobcode', 'character varying', 4::integer),
        ('department', 'deptcode', 'character varying', 3::integer)
    ) AS expected(table_name, key_column, data_type, max_length)
    LEFT JOIN information_schema.columns AS key_column
      ON key_column.table_schema = 'public'
     AND key_column.table_name = expected.table_name
     AND key_column.column_name = expected.key_column
    LEFT JOIN information_schema.columns AS deletion_column
      ON deletion_column.table_schema = 'public'
     AND deletion_column.table_name = expected.table_name
     AND deletion_column.column_name = 'is_deleted'
    WHERE key_column.column_name IS NULL
       OR key_column.data_type IS DISTINCT FROM expected.data_type
       OR key_column.character_maximum_length IS DISTINCT FROM expected.max_length
       OR deletion_column.data_type IS DISTINCT FROM 'boolean'
       OR deletion_column.is_nullable IS DISTINCT FROM 'NO'
       OR deletion_column.column_default IS DISTINCT FROM 'false'
  ) THEN
    RAISE EXCEPTION
      'Job History actor mutations require the application Employee, Job, and Department identifiers and is_deleted flags';
  END IF;

  IF to_regprocedure('public.audit_user()') IS NULL
     OR to_regprocedure('public.audit_stamp(text)') IS NULL THEN
    RAISE EXCEPTION
      'Job History actor mutations require the existing audit_user() and audit_stamp(text) helpers';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('jobhistory_aiu_audit', 'trg_audit_log', 'AFTER INSERT OR UPDATE', 'ROW'),
        ('jobhistory_bd_block', 'trg_block_hard_delete', 'BEFORE DELETE', 'ROW'),
        ('jobhistory_biu_stamp', 'trg_set_stamp', 'BEFORE INSERT OR UPDATE', 'ROW'),
        ('jobhistory_bt_block', 'trg_block_hard_delete', 'BEFORE TRUNCATE', 'STATEMENT'),
        ('jobhistory_bu_check', 'trg_check_children', 'BEFORE UPDATE', 'ROW')
    ) AS expected(trigger_name, function_name, trigger_event, trigger_level)
    LEFT JOIN pg_catalog.pg_trigger AS actual
      ON actual.tgrelid = 'public.jobhistory'::regclass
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
         expected.trigger_name = 'jobhistory_aiu_audit'
         AND pg_catalog.encode(actual.tgargs, 'hex') <>
           '656d706e6f006a6f62636f6465006566666461746500'
       )
  ) THEN
    RAISE EXCEPTION
      'Job History actor mutations require the existing audit, hard-delete, stamp, and child-check triggers';
  END IF;
END;
$preflight$;

DO $duplicate_check$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.jobhistory
    WHERE NOT is_deleted
    GROUP BY empno, effdate
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot create the active Job History effective-date index: resolve duplicate active employee/effective-date records without deleting history';
  END IF;
END;
$duplicate_check$;

CREATE UNIQUE INDEX jobhistory_active_empno_effdate_is_deleted_uq
  ON public.jobhistory (empno, effdate)
  WHERE is_deleted = false;

COMMENT ON INDEX public.jobhistory_active_empno_effdate_is_deleted_uq IS
  'Allows at most one active Job History assignment per employee and effective date; soft-deleted history remains preserved.';

CREATE OR REPLACE FUNCTION public.mutate_jobhistory_with_actor(
  p_action text,
  p_empno text,
  p_source_jobcode text,
  p_source_effdate date,
  p_jobcode text,
  p_effdate date,
  p_salary numeric,
  p_deptcode text,
  p_actor_name text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_action text := NULLIF(pg_catalog.btrim(p_action), '');
  v_empno text := NULLIF(pg_catalog.btrim(p_empno), '');
  v_source_jobcode text := NULLIF(pg_catalog.btrim(p_source_jobcode), '');
  v_jobcode text := NULLIF(pg_catalog.btrim(p_jobcode), '');
  v_deptcode text := NULLIF(pg_catalog.btrim(p_deptcode), '');
  v_actor_name text := NULLIF(pg_catalog.btrim(p_actor_name), '');
  v_rows integer;
BEGIN
  IF v_actor_name IS NULL
     OR pg_catalog.lower(v_actor_name) = 'authenticator'
     OR pg_catalog.char_length(v_actor_name) > 32 THEN
    RAISE EXCEPTION 'A verified Job History actor name is required.'
      USING ERRCODE = '22023';
  END IF;

  IF v_action IS NULL OR v_action NOT IN ('add', 'edit', 'delete') THEN
    RAISE EXCEPTION 'Unsupported Job History mutation.'
      USING ERRCODE = '22023';
  END IF;

  IF v_empno IS NULL OR pg_catalog.char_length(v_empno) > 5 THEN
    RAISE EXCEPTION 'Employee No. is required and must be at most 5 characters.'
      USING ERRCODE = '22023';
  END IF;

  IF v_action = 'add' THEN
    IF v_source_jobcode IS NOT NULL OR p_source_effdate IS NOT NULL THEN
      RAISE EXCEPTION 'Source Job History keys are not allowed when adding.'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    IF v_source_jobcode IS NULL
       OR pg_catalog.char_length(v_source_jobcode) > 4
       OR p_source_effdate IS NULL THEN
      RAISE EXCEPTION 'Source Job Code and Effective Date are required.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_action IN ('add', 'edit') THEN
    IF v_jobcode IS NULL OR pg_catalog.char_length(v_jobcode) > 4 THEN
      RAISE EXCEPTION 'Job Code is required and must be at most 4 characters.'
        USING ERRCODE = '22023';
    END IF;
    IF p_effdate IS NULL THEN
      RAISE EXCEPTION 'Effective Date is required.'
        USING ERRCODE = '22023';
    END IF;
    IF v_deptcode IS NULL OR pg_catalog.char_length(v_deptcode) > 3 THEN
      RAISE EXCEPTION 'Department Code is required and must be at most 3 characters.'
        USING ERRCODE = '22023';
    END IF;
    IF p_salary IS NULL
       OR p_salary::text IN ('NaN', 'Infinity', '-Infinity')
       OR p_salary < 0
       OR p_salary > 99999999.99
       OR p_salary <> pg_catalog.round(p_salary, 2) THEN
      RAISE EXCEPTION 'Salary must be a nonnegative amount with at most two decimal places.'
        USING ERRCODE = '22023';
    END IF;

    PERFORM 1
    FROM public.employee
    WHERE empno = v_empno
      AND is_deleted = false;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Employee does not exist or is inactive.'
        USING ERRCODE = '22023';
    END IF;

    PERFORM 1
    FROM public.job
    WHERE jobcode = v_jobcode
      AND is_deleted = false;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Job does not exist or is inactive.'
        USING ERRCODE = '22023';
    END IF;

    PERFORM 1
    FROM public.department
    WHERE deptcode = v_deptcode
      AND is_deleted = false;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Department does not exist or is inactive.'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    IF v_jobcode IS NOT NULL
       OR p_effdate IS NOT NULL
       OR p_salary IS NOT NULL
       OR v_deptcode IS NOT NULL THEN
      RAISE EXCEPTION 'Target Job History fields are not allowed when deleting.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_action IN ('edit', 'delete') THEN
    PERFORM 1
    FROM public.jobhistory
    WHERE empno = v_empno
      AND jobcode = v_source_jobcode
      AND effdate = p_source_effdate
      AND is_deleted = false
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN false;
    END IF;
  END IF;

  PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

  IF v_action = 'add' THEN
    INSERT INTO public.jobhistory (
      empno, jobcode, effdate, salary, deptcode, is_deleted
    )
    VALUES (
      v_empno, v_jobcode, p_effdate, p_salary, v_deptcode, false
    );
    RETURN true;
  ELSIF v_action = 'edit' THEN
    UPDATE public.jobhistory
    SET jobcode = v_jobcode,
        effdate = p_effdate,
        salary = p_salary,
        deptcode = v_deptcode
    WHERE empno = v_empno
      AND jobcode = v_source_jobcode
      AND effdate = p_source_effdate
      AND is_deleted = false;
  ELSE
    UPDATE public.jobhistory
    SET is_deleted = true
    WHERE empno = v_empno
      AND jobcode = v_source_jobcode
      AND effdate = p_source_effdate
      AND is_deleted = false;
  END IF;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.mutate_jobhistory_with_actor(
  text, text, text, date, text, date, numeric, text, text
) FROM PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.jobhistory FROM PUBLIC;
REVOKE INSERT (empno, jobcode, effdate, salary, deptcode, is_deleted, stamp),
  UPDATE (empno, jobcode, effdate, salary, deptcode, is_deleted, stamp)
ON TABLE public.jobhistory FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon'
  ) THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.mutate_jobhistory_with_actor(text, text, text, date, text, date, numeric, text, text) FROM anon';
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.jobhistory FROM anon';
    EXECUTE 'REVOKE INSERT (empno, jobcode, effdate, salary, deptcode, is_deleted, stamp), UPDATE (empno, jobcode, effdate, salary, deptcode, is_deleted, stamp) ON TABLE public.jobhistory FROM anon';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated'
  ) THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.mutate_jobhistory_with_actor(text, text, text, date, text, date, numeric, text, text) FROM authenticated';
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.jobhistory FROM authenticated';
    EXECUTE 'REVOKE INSERT (empno, jobcode, effdate, salary, deptcode, is_deleted, stamp), UPDATE (empno, jobcode, effdate, salary, deptcode, is_deleted, stamp) ON TABLE public.jobhistory FROM authenticated';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role'
  ) THEN
    EXECUTE 'REVOKE INSERT, UPDATE ON TABLE public.jobhistory FROM service_role';
    EXECUTE 'REVOKE INSERT (empno, jobcode, effdate, salary, deptcode, is_deleted, stamp), UPDATE (empno, jobcode, effdate, salary, deptcode, is_deleted, stamp) ON TABLE public.jobhistory FROM service_role';
    EXECUTE 'GRANT SELECT ON TABLE public.jobhistory TO service_role';
    EXECUTE 'GRANT INSERT (empno, jobcode, effdate, salary, deptcode, is_deleted) ON TABLE public.jobhistory TO service_role';
    EXECUTE 'GRANT UPDATE (jobcode, effdate, salary, deptcode, is_deleted) ON TABLE public.jobhistory TO service_role';
    EXECUTE 'REVOKE DELETE, TRUNCATE ON TABLE public.jobhistory FROM service_role';
    EXECUTE 'GRANT INSERT ON TABLE public.audit_log TO service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.mutate_jobhistory_with_actor(text, text, text, date, text, date, numeric, text, text) TO service_role';
  END IF;
END;
$grants$;

NOTIFY pgrst, 'reload schema';

COMMIT;
