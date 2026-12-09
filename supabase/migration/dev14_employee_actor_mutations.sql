
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.employee') IS NULL THEN
    RAISE EXCEPTION 'Employee actor mutations require public.employee';
  END IF;

  IF to_regclass('public.audit_log') IS NULL THEN
    RAISE EXCEPTION 'Employee actor mutations require public.audit_log';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('empno', 'character varying', 5::bigint, 'NO', NULL::text),
        ('lastname', 'character varying', 15::bigint, 'YES', NULL::text),
        ('firstname', 'character varying', 15::bigint, 'YES', NULL::text),
        ('gender', 'character', 1::bigint, 'YES', NULL::text),
        ('birthdate', 'date', NULL::bigint, 'YES', NULL::text),
        ('hiredate', 'date', NULL::bigint, 'YES', NULL::text),
        ('sepdate', 'date', NULL::bigint, 'YES', NULL::text),
        ('is_deleted', 'boolean', NULL::bigint, 'NO', 'false'),
        ('stamp', 'character varying', 60::bigint, 'YES', NULL::text)
    ) AS expected(column_name, data_type, max_length, is_nullable, column_default)
    LEFT JOIN information_schema.columns AS actual
      ON actual.table_schema = 'public'
     AND actual.table_name = 'employee'
     AND actual.column_name = expected.column_name
    WHERE actual.column_name IS NULL
       OR actual.data_type IS DISTINCT FROM expected.data_type
       OR actual.character_maximum_length IS DISTINCT FROM expected.max_length
       OR actual.is_nullable IS DISTINCT FROM expected.is_nullable
       OR actual.column_default IS DISTINCT FROM expected.column_default
  ) THEN
    RAISE EXCEPTION
      'Employee actor mutations require the legacy employee columns and audit fields from the application schema';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'employee'
      AND column_name = 'status'
  ) THEN
    RAISE EXCEPTION 'public.employee must use is_deleted, not status';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.employee'::regclass
      AND contype = 'p'
      AND pg_catalog.pg_get_constraintdef(oid) = 'PRIMARY KEY (empno)'
  ) THEN
    RAISE EXCEPTION 'public.employee requires empno as its primary key';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.employee'::regclass
      AND contype = 'c'
      AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%gender%'
      AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%M%'
      AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%F%'
  ) THEN
    RAISE EXCEPTION 'public.employee requires its existing M/F gender constraint';
  END IF;

  IF to_regprocedure('public.audit_user()') IS NULL
     OR to_regprocedure('public.audit_stamp(text)') IS NULL THEN
    RAISE EXCEPTION
      'Employee actor mutations require the existing audit_user() and audit_stamp(text) helpers';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('employee_aiu_audit', 'trg_audit_log', 'AFTER INSERT OR UPDATE', 'ROW'),
        ('employee_bd_block', 'trg_block_hard_delete', 'BEFORE DELETE', 'ROW'),
        ('employee_biu_stamp', 'trg_set_employee_stamp', 'BEFORE INSERT OR UPDATE', 'ROW'),
        ('employee_bt_block', 'trg_block_hard_delete', 'BEFORE TRUNCATE', 'STATEMENT'),
        ('employee_bu_check', 'trg_check_children', 'BEFORE UPDATE', 'ROW')
    ) AS expected(trigger_name, function_name, trigger_event, trigger_level)
    LEFT JOIN pg_catalog.pg_trigger AS actual
      ON actual.tgrelid = 'public.employee'::regclass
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
         expected.trigger_name = 'employee_aiu_audit'
         AND pg_catalog.encode(actual.tgargs, 'hex') <> '656d706e6f00'
       )
  ) THEN
    RAISE EXCEPTION
      'Employee actor mutations require the existing audit, hard-delete, stamp, and child-check triggers';
  END IF;
END;
$preflight$;

DROP TRIGGER IF EXISTS employee_bu_check ON public.employee;

CREATE TRIGGER employee_bu_check
  BEFORE UPDATE ON public.employee
  FOR EACH ROW
  WHEN (NOT (NEW.is_deleted AND NOT OLD.is_deleted))
  EXECUTE FUNCTION public.trg_check_children();

CREATE OR REPLACE FUNCTION public.trg_set_employee_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_actor_name text := NULLIF(pg_catalog.btrim(
    pg_catalog.current_setting('app.username', true)
  ), '');
BEGIN
  IF v_actor_name IS NULL
     OR pg_catalog.lower(v_actor_name) = 'authenticator'
     OR pg_catalog.char_length(v_actor_name) > 32 THEN
    RAISE EXCEPTION 'A verified Employee actor name is required.'
      USING ERRCODE = '22023';
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.stamp := public.audit_stamp('CREATED');
  ELSIF (pg_catalog.to_jsonb(OLD) - 'stamp') =
        (pg_catalog.to_jsonb(NEW) - 'stamp') THEN
    NEW.stamp := OLD.stamp;
  ELSIF NOT OLD.is_deleted AND NEW.is_deleted THEN
    NEW.stamp := public.audit_stamp('DELETE');
  ELSIF OLD.is_deleted AND NOT NEW.is_deleted THEN
    NEW.stamp := public.audit_stamp('RESTORE');
  ELSE
    NEW.stamp := public.audit_stamp('EDITED');
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS employee_biu_stamp ON public.employee;

CREATE TRIGGER employee_biu_stamp
  BEFORE INSERT OR UPDATE ON public.employee
  FOR EACH ROW EXECUTE FUNCTION public.trg_set_employee_stamp();

CREATE OR REPLACE FUNCTION public.mutate_employee_with_actor(
  p_action text,
  p_empno text,
  p_lastname text,
  p_firstname text,
  p_gender text,
  p_birthdate date,
  p_hiredate date,
  p_sepdate date,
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
  v_lastname text := NULLIF(pg_catalog.btrim(p_lastname), '');
  v_firstname text := NULLIF(pg_catalog.btrim(p_firstname), '');
  v_gender text := NULLIF(pg_catalog.btrim(p_gender), '');
  v_actor_name text := NULLIF(pg_catalog.btrim(p_actor_name), '');
  v_hiredate date;
  v_rows integer;
BEGIN
  IF v_actor_name IS NULL
     OR pg_catalog.lower(v_actor_name) = 'authenticator'
     OR pg_catalog.char_length(v_actor_name) > 32 THEN
    RAISE EXCEPTION 'A verified Employee actor name is required.'
      USING ERRCODE = '22023';
  END IF;

  IF v_action IS NULL
     OR v_action NOT IN ('add', 'edit', 'delete', 'restore', 'sepdate') THEN
    RAISE EXCEPTION 'Unsupported Employee mutation.'
      USING ERRCODE = '22023';
  END IF;

  IF v_empno IS NULL OR pg_catalog.char_length(v_empno) > 5 THEN
    RAISE EXCEPTION 'Employee No. is required and must be at most 5 characters.'
      USING ERRCODE = '22023';
  END IF;

  IF v_action IN ('add', 'edit') THEN
    IF v_lastname IS NULL OR pg_catalog.char_length(v_lastname) > 15 THEN
      RAISE EXCEPTION 'Last Name is required and must be at most 15 characters.'
        USING ERRCODE = '22023';
    END IF;

    IF v_firstname IS NULL OR pg_catalog.char_length(v_firstname) > 15 THEN
      RAISE EXCEPTION 'First Name is required and must be at most 15 characters.'
        USING ERRCODE = '22023';
    END IF;

    IF v_gender IS NULL OR v_gender NOT IN ('M', 'F') THEN
      RAISE EXCEPTION 'Gender must be M or F.'
        USING ERRCODE = '22023';
    END IF;

    IF p_birthdate IS NULL OR p_hiredate IS NULL OR p_birthdate >= p_hiredate THEN
      RAISE EXCEPTION 'Birth Date must be earlier than Hire Date.'
        USING ERRCODE = '22023';
    END IF;

    IF p_sepdate IS NOT NULL AND p_sepdate < p_hiredate THEN
      RAISE EXCEPTION 'Separation Date cannot be earlier than Hire Date.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

  IF v_action = 'sepdate' THEN

  SELECT hiredate INTO v_hiredate
  FROM public.employee
  WHERE empno = v_empno
  FOR UPDATE;
  
    IF NOT FOUND THEN
      RETURN false;
    END IF;

    IF p_sepdate IS NOT NULL
       AND (v_hiredate IS NULL OR p_sepdate < v_hiredate) THEN
      RAISE EXCEPTION 'Separation Date cannot be earlier than Hire Date.'
        USING ERRCODE = '22023';
    END IF;

    UPDATE public.employee
    SET sepdate = p_sepdate
    WHERE empno = v_empno;

    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows > 0;
  END IF;

  IF v_action = 'add' THEN
    INSERT INTO public.employee (
      empno, lastname, firstname, gender, birthdate, hiredate, sepdate, is_deleted
    )
    VALUES (
      v_empno, v_lastname, v_firstname, v_gender,
      p_birthdate, p_hiredate, p_sepdate, false
    );

    RETURN true;

  ELSIF v_action = 'edit' THEN
    UPDATE public.employee
    SET lastname = v_lastname,
        firstname = v_firstname,
        gender = v_gender,
        birthdate = p_birthdate,
        hiredate = p_hiredate,
        sepdate = p_sepdate
    WHERE empno = v_empno
      AND is_deleted = false;

  ELSE
    UPDATE public.employee
    SET is_deleted = (v_action = 'delete')
    WHERE empno = v_empno
      AND is_deleted = (v_action = 'restore');
  END IF;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.mutate_employee_with_actor(
  text, text, text, text, text, date, date, date, text
) FROM PUBLIC;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
ON TABLE public.employee FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon'
  ) THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.mutate_employee_with_actor(text, text, text, text, text, date, date, date, text) FROM anon';

    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.employee FROM anon';

    EXECUTE 'REVOKE INSERT (empno, lastname, firstname, gender, birthdate, hiredate, sepdate, is_deleted, stamp), UPDATE (empno, lastname, firstname, gender, birthdate, hiredate, sepdate, is_deleted, stamp) ON TABLE public.employee FROM anon';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated'
  ) THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.mutate_employee_with_actor(text, text, text, text, text, date, date, date, text) FROM authenticated';

    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.employee FROM authenticated';

    EXECUTE 'REVOKE INSERT (empno, lastname, firstname, gender, birthdate, hiredate, sepdate, is_deleted, stamp), UPDATE (empno, lastname, firstname, gender, birthdate, hiredate, sepdate, is_deleted, stamp) ON TABLE public.employee FROM authenticated';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role'
  ) THEN
    EXECUTE 'REVOKE INSERT, UPDATE ON TABLE public.employee FROM service_role';

    EXECUTE 'REVOKE INSERT (empno, lastname, firstname, gender, birthdate, hiredate, sepdate, is_deleted, stamp), UPDATE (empno, lastname, firstname, gender, birthdate, hiredate, sepdate, is_deleted, stamp) ON TABLE public.employee FROM service_role';

    EXECUTE 'GRANT SELECT ON TABLE public.employee TO service_role';

    EXECUTE 'GRANT INSERT (empno, lastname, firstname, gender, birthdate, hiredate, sepdate, is_deleted) ON TABLE public.employee TO service_role';

    EXECUTE 'GRANT UPDATE (lastname, firstname, gender, birthdate, hiredate, sepdate, is_deleted) ON TABLE public.employee TO service_role';

    EXECUTE 'REVOKE DELETE, TRUNCATE ON TABLE public.employee FROM service_role';

    EXECUTE 'GRANT INSERT ON TABLE public.audit_log TO service_role';

    EXECUTE 'GRANT EXECUTE ON FUNCTION public.mutate_employee_with_actor(text, text, text, text, text, date, date, date, text) TO service_role';
  END IF;
END;
$grants$;

NOTIFY pgrst, 'reload schema';

COMMIT;
