BEGIN;

DO $payment_preflight$
BEGIN
  IF to_regclass('public.payment') IS NULL
     OR to_regclass('public.sales') IS NULL
     OR to_regclass('public.salesdetail') IS NULL
     OR to_regclass('public.pricehist') IS NULL
     OR to_regclass('public.audit_log') IS NULL THEN
    RAISE EXCEPTION
      'Payment recording requires Payment, Sales, Sales Detail, Price History, and audit tables';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('orno', 'character varying', 8::integer, NULL::integer, NULL::integer, 'NO'::text),
        ('paydate', 'date', NULL::integer, NULL::integer, NULL::integer, 'YES'::text),
        ('amount', 'numeric', NULL::integer, 10::integer, 2::integer, 'YES'::text),
        ('transno', 'character varying', 8::integer, NULL::integer, NULL::integer, 'YES'::text),
        ('is_deleted', 'boolean', NULL::integer, NULL::integer, NULL::integer, 'NO'::text),
        ('stamp', 'character varying', 60::integer, NULL::integer, NULL::integer, 'YES'::text)
    ) AS expected(
      column_name, data_type, max_length, numeric_precision, numeric_scale, is_nullable
    )
    LEFT JOIN information_schema.columns AS actual
      ON actual.table_schema = 'public'
     AND actual.table_name = 'payment'
     AND actual.column_name = expected.column_name
    WHERE actual.column_name IS NULL
       OR actual.data_type IS DISTINCT FROM expected.data_type
       OR (
         expected.max_length IS NOT NULL
         AND actual.character_maximum_length IS DISTINCT FROM expected.max_length
       )
       OR (
         expected.numeric_precision IS NOT NULL
         AND actual.numeric_precision IS DISTINCT FROM expected.numeric_precision
       )
       OR (
         expected.numeric_scale IS NOT NULL
         AND actual.numeric_scale IS DISTINCT FROM expected.numeric_scale
       )
       OR actual.is_nullable IS DISTINCT FROM expected.is_nullable
  ) THEN
    RAISE EXCEPTION
      'Payment columns or nullability do not match the inspected legacy schema';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns AS actual
    WHERE actual.table_schema = 'public'
      AND actual.table_name = 'payment'
      AND actual.column_name NOT IN (
        'orno', 'paydate', 'amount', 'transno', 'is_deleted', 'stamp'
      )
  ) THEN
    RAISE EXCEPTION 'Payment contains unexpected columns';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint AS constraint_row
    JOIN pg_catalog.pg_attribute AS payment_key
      ON payment_key.attrelid = constraint_row.conrelid
     AND payment_key.attname = 'orno'
     AND NOT payment_key.attisdropped
    WHERE constraint_row.conrelid = 'public.payment'::regclass
      AND constraint_row.contype = 'p'
      AND constraint_row.conkey = ARRAY[payment_key.attnum]::smallint[]
  ) THEN
    RAISE EXCEPTION 'Payment requires its existing ORNo primary key';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint AS constraint_row
    JOIN pg_catalog.pg_attribute AS payment_key
      ON payment_key.attrelid = constraint_row.conrelid
     AND payment_key.attname = 'transno'
     AND NOT payment_key.attisdropped
    JOIN pg_catalog.pg_attribute AS sales_key
      ON sales_key.attrelid = constraint_row.confrelid
     AND sales_key.attname = 'transno'
     AND NOT sales_key.attisdropped
    WHERE constraint_row.conrelid = 'public.payment'::regclass
      AND constraint_row.confrelid = 'public.sales'::regclass
      AND constraint_row.contype = 'f'
      AND constraint_row.conkey = ARRAY[payment_key.attnum]::smallint[]
      AND constraint_row.confkey = ARRAY[sales_key.attnum]::smallint[]
      AND constraint_row.confdeltype IN ('a', 'r')
  ) THEN
    RAISE EXCEPTION
      'Payment requires its existing non-cascading Sales transaction foreign key';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint AS constraint_row
    WHERE constraint_row.conrelid = 'public.payment'::regclass
      AND constraint_row.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(constraint_row.oid) ILIKE '%amount%'
  ) THEN
    RAISE EXCEPTION
      'Payment amount checks differ from the inspected legacy schema';
  END IF;

  IF to_regprocedure('public.audit_stamp(text)') IS NULL
     OR to_regprocedure('public.trg_set_stamp()') IS NULL
     OR to_regprocedure('public.trg_audit_log()') IS NULL
     OR to_regprocedure('public.trg_block_hard_delete()') IS NULL
     OR to_regprocedure('public.trg_check_children()') IS NULL
     OR to_regprocedure('public.salesdetail_list_with_totals(text,text,boolean)') IS NULL THEN
    RAISE EXCEPTION
      'Payment recording requires existing audit, stamp, hard-delete, child-check, and Sales total functions';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('payment_bu_check', 'trg_check_children', 'BEFORE UPDATE'),
        ('payment_biu_stamp', 'trg_set_stamp', 'BEFORE INSERT OR UPDATE'),
        ('payment_aiu_audit', 'trg_audit_log', 'AFTER INSERT OR UPDATE'),
        ('payment_bd_block', 'trg_block_hard_delete', 'BEFORE DELETE'),
        ('payment_bt_block', 'trg_block_hard_delete', 'BEFORE TRUNCATE')
    ) AS expected(trigger_name, function_name, trigger_event)
    LEFT JOIN pg_catalog.pg_trigger AS actual
      ON actual.tgrelid = 'public.payment'::regclass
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
      'Payment requires enabled audit, stamp, child-check, and hard-delete triggers';
  END IF;

  IF to_regrole('anon') IS NULL
     OR to_regrole('authenticated') IS NULL
     OR to_regrole('service_role') IS NULL THEN
    RAISE EXCEPTION 'Payment recording requires the existing Supabase API roles';
  END IF;

  IF NOT has_function_privilege(
       'service_role',
       'public.salesdetail_list_with_totals(text,text,boolean)',
       'EXECUTE'
     )
     OR EXISTS (
       SELECT 1
       FROM (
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
       ) AS required_column(table_name, column_name)
       WHERE NOT has_column_privilege(
         'service_role',
         'public.' || pg_catalog.quote_ident(required_column.table_name),
         required_column.column_name,
         'SELECT'
       )
     ) THEN
    RAISE EXCEPTION
      'service_role lacks privileges required by the Sales Total dependency';
  END IF;
END;
$payment_preflight$;

CREATE OR REPLACE FUNCTION public.salespayment_list_with_totals(
  p_transno text,
  p_status text,
  p_include_inactive_sale boolean
)
RETURNS TABLE (
  transno varchar(8),
  orno varchar(8),
  paydate date,
  amount numeric(10,2),
  is_deleted boolean,
  stamp text,
  sale_total numeric,
  total_payments numeric,
  balance numeric,
  sales_total_unavailable boolean,
  total_payments_unavailable boolean
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF p_transno IS NULL OR p_transno !~ '^TR[0-9]{6}$'
     OR p_status IS NULL
     OR p_status NOT IN ('all', 'active', 'inactive')
     OR p_include_inactive_sale IS NULL
     OR (NOT p_include_inactive_sale AND p_status <> 'active') THEN
    RAISE EXCEPTION 'Invalid Payment list arguments'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH eligible_sale AS (
    SELECT sale.transno
    FROM public.sales AS sale
    WHERE sale.transno = p_transno
      AND (p_include_inactive_sale OR sale.is_deleted = false)
  ),
  calculated_sale_total AS (
    SELECT
      sale.transno,
      CASE
        WHEN pg_catalog.bool_or(details.has_missing_active_price) THEN NULL::numeric
        ELSE pg_catalog.max(details.sale_total::numeric)
      END AS sale_total
    FROM eligible_sale AS sale
    CROSS JOIN LATERAL public.salesdetail_list_with_totals(
      sale.transno::text,
      'all',
      p_include_inactive_sale
    ) AS details
    GROUP BY sale.transno
  ),
  calculated_payment_total AS (
    SELECT
      sale.transno,
      CASE
        WHEN pg_catalog.bool_or(
          payment.orno IS NOT NULL AND payment.amount IS NULL
        ) THEN NULL::numeric
        ELSE COALESCE(pg_catalog.sum(payment.amount), 0::numeric)
      END AS total_payments,
      COALESCE(
        pg_catalog.bool_or(
          payment.orno IS NOT NULL AND payment.amount IS NULL
        ),
        false
      ) AS total_payments_unavailable
    FROM eligible_sale AS sale
    LEFT JOIN public.payment AS payment
      ON payment.transno = sale.transno
     AND payment.is_deleted = false
    GROUP BY sale.transno
  ),
  visible_payments AS (
    SELECT
      payment.transno,
      payment.orno,
      payment.paydate,
      payment.amount,
      payment.is_deleted,
      payment.stamp::text AS stamp
    FROM public.payment AS payment
    WHERE payment.transno = p_transno
      AND (
        p_status = 'all'
        OR (p_status = 'active' AND payment.is_deleted = false)
        OR (p_status = 'inactive' AND payment.is_deleted = true)
      )
  )
  SELECT
    sale.transno,
    payment.orno,
    payment.paydate,
    payment.amount,
    payment.is_deleted,
    payment.stamp,
    sale_total.sale_total,
    payment_total.total_payments,
    CASE
      WHEN sale_total.sale_total IS NULL
        OR payment_total.total_payments_unavailable THEN NULL::numeric
      ELSE sale_total.sale_total - payment_total.total_payments
    END AS balance,
    sale_total.sale_total IS NULL AS sales_total_unavailable,
    payment_total.total_payments_unavailable
  FROM eligible_sale AS sale
  JOIN calculated_sale_total AS sale_total
    ON sale_total.transno = sale.transno
  JOIN calculated_payment_total AS payment_total
    ON payment_total.transno = sale.transno
  LEFT JOIN visible_payments AS payment
    ON payment.transno = sale.transno
  ORDER BY payment.paydate DESC NULLS LAST, payment.orno;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mutate_payment_with_actor(
  p_action text,
  p_transno text,
  p_orno text,
  p_paydate date,
  p_amount numeric,
  p_actor_name text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_transno text := NULLIF(pg_catalog.btrim(p_transno), '');
  v_orno text := NULLIF(pg_catalog.btrim(p_orno), '');
  v_actor_name text := NULLIF(pg_catalog.btrim(p_actor_name), '');
  v_sale_is_deleted boolean;
  v_payment_is_deleted boolean;
  v_rows integer;
BEGIN
  IF v_actor_name IS NULL
     OR pg_catalog.lower(v_actor_name) = 'authenticator'
     OR pg_catalog.char_length(v_actor_name) > 30 THEN
    RAISE EXCEPTION 'A verified Payment actor is required'
      USING ERRCODE = '22023';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('add', 'delete', 'restore') THEN
    RAISE EXCEPTION 'Unsupported Payment action'
      USING ERRCODE = '22023';
  END IF;
  IF v_transno IS NULL OR v_transno !~ '^TR[0-9]{6}$'
     OR v_orno IS NULL OR pg_catalog.char_length(v_orno) <> 8 THEN
    RAISE EXCEPTION 'Invalid Payment identifiers'
      USING ERRCODE = '22023';
  END IF;
  IF p_action = 'add' THEN
    IF p_paydate IS NULL OR p_amount IS NULL
       OR p_amount <> pg_catalog.round(p_amount, 2)
       OR pg_catalog.abs(p_amount) > 99999999.99 THEN
      RAISE EXCEPTION 'Invalid Payment date or amount'
        USING ERRCODE = '22023';
    END IF;
  ELSIF p_paydate IS NOT NULL OR p_amount IS NOT NULL THEN
    RAISE EXCEPTION 'Status changes accept only the Payment identifiers'
      USING ERRCODE = '22023';
  END IF;

  IF p_action IN ('add', 'restore') THEN
    SELECT sale.is_deleted
      INTO v_sale_is_deleted
      FROM public.sales AS sale
     WHERE sale.transno = v_transno
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Sales transaction was not found'
        USING ERRCODE = '23503';
    END IF;
    IF v_sale_is_deleted THEN
      RAISE EXCEPTION 'Sales transaction is inactive'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

  IF p_action = 'add' THEN
    INSERT INTO public.payment (orno, paydate, amount, transno)
    VALUES (v_orno, p_paydate, p_amount, v_transno);
    RETURN true;
  END IF;

  SELECT payment.is_deleted
    INTO v_payment_is_deleted
    FROM public.payment AS payment
   WHERE payment.orno = v_orno
     AND payment.transno = v_transno
   FOR UPDATE;
  IF NOT FOUND
     OR (p_action = 'delete' AND v_payment_is_deleted)
     OR (p_action = 'restore' AND NOT v_payment_is_deleted) THEN
    RETURN false;
  END IF;

  UPDATE public.payment
     SET is_deleted = (p_action = 'delete')
   WHERE orno = v_orno
     AND transno = v_transno;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$function$;

REVOKE ALL ON TABLE public.payment
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE SELECT (orno, paydate, amount, transno, is_deleted, stamp),
  INSERT (orno, paydate, amount, transno),
  UPDATE (orno, paydate, amount, transno, is_deleted, stamp)
  ON TABLE public.payment
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT (orno, paydate, amount, transno, is_deleted, stamp)
  ON TABLE public.payment TO service_role;
GRANT INSERT (orno, paydate, amount, transno)
  ON TABLE public.payment TO service_role;
GRANT UPDATE (is_deleted)
  ON TABLE public.payment TO service_role;
GRANT INSERT ON TABLE public.audit_log TO service_role;

REVOKE ALL ON FUNCTION public.salespayment_list_with_totals(text, text, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mutate_payment_with_actor(
  text, text, text, date, numeric, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.salespayment_list_with_totals(text, text, boolean)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.mutate_payment_with_actor(
  text, text, text, date, numeric, text
) TO service_role;

DO $payment_permissions_postflight$
BEGIN
  IF NOT has_column_privilege('service_role', 'public.payment', 'orno', 'SELECT')
     OR NOT has_column_privilege('service_role', 'public.payment', 'paydate', 'SELECT')
     OR NOT has_column_privilege('service_role', 'public.payment', 'amount', 'SELECT')
     OR NOT has_column_privilege('service_role', 'public.payment', 'transno', 'SELECT')
     OR NOT has_column_privilege('service_role', 'public.payment', 'is_deleted', 'SELECT')
     OR NOT has_column_privilege('service_role', 'public.payment', 'stamp', 'SELECT')
     OR NOT has_column_privilege('service_role', 'public.payment', 'orno', 'INSERT')
     OR NOT has_column_privilege('service_role', 'public.payment', 'paydate', 'INSERT')
     OR NOT has_column_privilege('service_role', 'public.payment', 'amount', 'INSERT')
     OR NOT has_column_privilege('service_role', 'public.payment', 'transno', 'INSERT')
     OR NOT has_column_privilege('service_role', 'public.payment', 'is_deleted', 'UPDATE')
     OR has_function_privilege(
       'anon',
       'public.salespayment_list_with_totals(text,text,boolean)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'authenticated',
       'public.salespayment_list_with_totals(text,text,boolean)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'anon',
       'public.mutate_payment_with_actor(text,text,text,date,numeric,text)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'authenticated',
       'public.mutate_payment_with_actor(text,text,text,date,numeric,text)',
       'EXECUTE'
     )
     OR NOT has_function_privilege(
       'service_role',
       'public.salespayment_list_with_totals(text,text,boolean)',
       'EXECUTE'
     )
     OR NOT has_function_privilege(
       'service_role',
       'public.mutate_payment_with_actor(text,text,text,date,numeric,text)',
       'EXECUTE'
     )
     OR NOT has_function_privilege(
       'service_role',
       'public.salesdetail_list_with_totals(text,text,boolean)',
       'EXECUTE'
     )
     OR NOT has_table_privilege('service_role', 'public.audit_log', 'INSERT')
     OR has_table_privilege('anon', 'public.payment', 'SELECT')
     OR has_table_privilege('authenticated', 'public.payment', 'SELECT')
     OR has_table_privilege('anon', 'public.payment', 'INSERT')
     OR has_table_privilege('authenticated', 'public.payment', 'INSERT')
     OR has_table_privilege('anon', 'public.payment', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.payment', 'UPDATE')
     OR has_table_privilege('anon', 'public.payment', 'DELETE')
     OR has_table_privilege('authenticated', 'public.payment', 'DELETE')
     OR has_table_privilege('service_role', 'public.payment', 'SELECT')
     OR has_table_privilege('service_role', 'public.payment', 'DELETE')
     OR has_table_privilege('service_role', 'public.payment', 'TRUNCATE')
     OR EXISTS (
       SELECT 1
       FROM (VALUES ('anon'), ('authenticated')) AS requested_role(role_name)
       CROSS JOIN (
         VALUES ('orno'), ('paydate'), ('amount'), ('transno'),
                ('is_deleted'), ('stamp')
       ) AS payment_column(column_name)
       WHERE has_column_privilege(
               requested_role.role_name,
               'public.payment',
               payment_column.column_name,
               'SELECT'
             )
          OR has_column_privilege(
               requested_role.role_name,
               'public.payment',
               payment_column.column_name,
               'INSERT'
             )
          OR has_column_privilege(
               requested_role.role_name,
               'public.payment',
               payment_column.column_name,
               'UPDATE'
             )
     )
     OR has_column_privilege(
       'service_role', 'public.payment', 'orno', 'UPDATE'
     )
     OR has_column_privilege(
       'service_role', 'public.payment', 'paydate', 'UPDATE'
     )
     OR has_column_privilege(
       'service_role', 'public.payment', 'amount', 'UPDATE'
     )
     OR has_column_privilege(
       'service_role', 'public.payment', 'transno', 'UPDATE'
     )
     OR has_column_privilege(
       'service_role', 'public.payment', 'stamp', 'UPDATE'
     )
     OR has_column_privilege(
       'service_role', 'public.payment', 'is_deleted', 'INSERT'
     )
     OR has_column_privilege(
       'service_role', 'public.payment', 'stamp', 'INSERT'
     ) THEN
    RAISE EXCEPTION
      'Payment function or column permissions do not match the service-role-only contract';
  END IF;
END;
$payment_permissions_postflight$;

NOTIFY pgrst, 'reload schema';

COMMIT;
