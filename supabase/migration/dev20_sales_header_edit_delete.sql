BEGIN;

DO $sales_header_preflight$
BEGIN
  IF to_regclass('public.sales') IS NULL
     OR to_regclass('public.customer') IS NULL
     OR to_regclass('public.employee') IS NULL
     OR to_regclass('public.salesdetail') IS NULL
     OR to_regclass('public.payment') IS NULL
     OR to_regclass('public.audit_log') IS NULL THEN
    RAISE EXCEPTION
      'Sales Header mutations require Sales, Customer, Employee, Sales Detail, Payment, and audit tables';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('sales', 'transno', 'character varying', 8::integer, 'NO'),
        ('sales', 'salesdate', 'date', NULL::integer, NULL::text),
        ('sales', 'custno', 'character varying', 5::integer, NULL::text),
        ('sales', 'empno', 'character varying', 5::integer, NULL::text),
        ('sales', 'is_deleted', 'boolean', NULL::integer, 'NO'),
        ('sales', 'stamp', 'character varying', NULL::integer, NULL::text),
        ('customer', 'custno', 'character varying', 5::integer, 'NO'),
        ('customer', 'is_deleted', 'boolean', NULL::integer, 'NO'),
        ('employee', 'empno', 'character varying', 5::integer, 'NO'),
        ('employee', 'is_deleted', 'boolean', NULL::integer, 'NO'),
        ('salesdetail', 'transno', 'character varying', 8::integer, 'NO'),
        ('salesdetail', 'is_deleted', 'boolean', NULL::integer, 'NO'),
        ('payment', 'transno', 'character varying', 8::integer, NULL::text),
        ('payment', 'is_deleted', 'boolean', NULL::integer, 'NO')
    ) AS expected(table_name, column_name, data_type, max_length, is_nullable)
    LEFT JOIN information_schema.columns AS actual
      ON actual.table_schema = 'public'
     AND actual.table_name = expected.table_name
     AND actual.column_name = expected.column_name
    WHERE actual.column_name IS NULL
       OR actual.data_type IS DISTINCT FROM expected.data_type
       OR (
         expected.max_length IS NOT NULL
         AND actual.character_maximum_length IS DISTINCT FROM expected.max_length
       )
       OR (
         expected.is_nullable IS NOT NULL
         AND actual.is_nullable IS DISTINCT FROM expected.is_nullable
       )
  ) THEN
    RAISE EXCEPTION
      'Sales Header mutations require the inspected Sales and related-record columns';
  END IF;

  IF to_regprocedure('public.audit_stamp(text)') IS NULL
     OR to_regprocedure('public.trg_set_stamp()') IS NULL
     OR to_regprocedure('public.trg_audit_log()') IS NULL
     OR to_regprocedure('public.trg_check_children()') IS NULL
     OR to_regprocedure('public.trg_block_hard_delete()') IS NULL THEN
    RAISE EXCEPTION
      'Sales Header mutations require existing audit, stamp, child-check, and hard-delete protections';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('sales_bu_check', 'trg_check_children', 'BEFORE UPDATE'),
        ('sales_biu_stamp', 'trg_set_stamp', 'BEFORE INSERT OR UPDATE'),
        ('sales_aiu_audit', 'trg_audit_log', 'AFTER INSERT OR UPDATE'),
        ('sales_bd_block', 'trg_block_hard_delete', 'BEFORE DELETE'),
        ('sales_bt_block', 'trg_block_hard_delete', 'BEFORE TRUNCATE')
    ) AS expected(trigger_name, function_name, trigger_event)
    LEFT JOIN pg_catalog.pg_trigger AS actual
      ON actual.tgrelid = 'public.sales'::regclass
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
  ) THEN
    RAISE EXCEPTION
      'Sales Header mutations require enabled Sales child-check, audit, stamp, and hard-delete triggers';
  END IF;
END;
$sales_header_preflight$;

CREATE OR REPLACE FUNCTION public.mutate_sales_header_with_actor(
  p_action text,
  p_transno text,
  p_salesdate date,
  p_custno text,
  p_empno text,
  p_auth_user_id uuid,
  p_actor_name text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_action text := NULLIF(pg_catalog.btrim(p_action), '');
  v_transno text := NULLIF(pg_catalog.btrim(p_transno), '');
  v_custno text := NULLIF(pg_catalog.btrim(p_custno), '');
  v_empno text := NULLIF(pg_catalog.btrim(p_empno), '');
  v_actor_name text := NULLIF(pg_catalog.btrim(p_actor_name), '');
  v_is_deleted boolean;
  v_rows integer;
BEGIN
  IF v_actor_name IS NULL
     OR pg_catalog.lower(v_actor_name) = 'authenticator'
     OR p_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'A verified Sales Header actor is required'
      USING ERRCODE = '22023';
  END IF;
  IF v_action IS NULL OR v_action NOT IN ('edit', 'delete', 'restore') THEN
    RAISE EXCEPTION 'Unsupported Sales Header action'
      USING ERRCODE = '22023';
  END IF;
  IF v_transno IS NULL OR v_transno !~ '^TR[0-9]{6}$' THEN
    RAISE EXCEPTION 'Invalid Sales transaction number'
      USING ERRCODE = '22023';
  END IF;
  IF v_action = 'edit' AND (
    p_salesdate IS NULL
    OR v_custno IS NULL OR pg_catalog.char_length(v_custno) > 5
    OR v_empno IS NULL OR pg_catalog.char_length(v_empno) > 5
  ) THEN
    RAISE EXCEPTION 'Invalid Sales Header fields'
      USING ERRCODE = '22023';
  END IF;
  IF v_action IN ('delete', 'restore') AND (
    p_salesdate IS NOT NULL OR p_custno IS NOT NULL OR p_empno IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Unexpected fields for Sales Header status change'
      USING ERRCODE = '22023';
  END IF;

  SELECT sale.is_deleted
    INTO v_is_deleted
    FROM public.sales AS sale
   WHERE sale.transno = v_transno
   FOR UPDATE;
  IF NOT FOUND
     OR (v_action = 'restore' AND NOT v_is_deleted)
     OR (v_action <> 'restore' AND v_is_deleted) THEN
    RETURN false;
  END IF;

  IF v_action = 'edit' THEN
    PERFORM 1
      FROM public.customer AS customer
     WHERE customer.custno = v_custno
       AND customer.is_deleted = false
     FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Customer is not active'
        USING ERRCODE = '23503';
    END IF;

    PERFORM 1
      FROM public.employee AS employee
     WHERE employee.empno = v_empno
       AND employee.is_deleted = false
     FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Employee is not active'
        USING ERRCODE = '23503';
    END IF;
  END IF;

  PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

  IF v_action = 'edit' THEN
    UPDATE public.sales
       SET salesdate = p_salesdate,
           custno = v_custno,
           empno = v_empno
     WHERE transno = v_transno
       AND is_deleted = false;
  ELSIF v_action = 'delete' THEN
    UPDATE public.sales
       SET is_deleted = true
     WHERE transno = v_transno
       AND is_deleted = false;
  ELSE
    UPDATE public.sales
       SET is_deleted = false
     WHERE transno = v_transno
       AND is_deleted = true;
  END IF;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$function$;

GRANT SELECT (transno, is_deleted)
  ON TABLE public.payment TO service_role;
GRANT UPDATE (salesdate, custno, empno, is_deleted)
  ON TABLE public.sales TO service_role;

REVOKE ALL ON FUNCTION public.mutate_sales_header_with_actor(
  text, text, date, text, text, uuid, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_sales_header_with_actor(
  text, text, date, text, text, uuid, text
) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
