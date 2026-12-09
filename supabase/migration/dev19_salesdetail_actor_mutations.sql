BEGIN;

DO $salesdetail_preflight$
BEGIN
  IF to_regclass('public.sales') IS NULL
     OR to_regclass('public.salesdetail') IS NULL
     OR to_regclass('public.product') IS NULL
     OR to_regclass('public.pricehist') IS NULL
     OR to_regclass('public.customer') IS NULL
     OR to_regclass('public.employee') IS NULL
     OR to_regclass('public.audit_log') IS NULL THEN
    RAISE EXCEPTION
      'Sales Detail mutations require the legacy Sales, Product, Price History, and audit tables';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('sales', 'transno'),
        ('sales', 'salesdate'),
        ('sales', 'custno'),
        ('sales', 'empno'),
        ('sales', 'is_deleted'),
        ('customer', 'custno'),
        ('customer', 'custname'),
        ('employee', 'empno'),
        ('employee', 'firstname'),
        ('employee', 'lastname'),
        ('product', 'prodcode'),
        ('product', 'description'),
        ('product', 'unit'),
        ('product', 'is_deleted'),
        ('pricehist', 'prodcode'),
        ('pricehist', 'effdate'),
        ('pricehist', 'unitprice'),
        ('pricehist', 'is_deleted')
    ) AS expected(table_name, column_name)
    LEFT JOIN information_schema.columns AS actual
      ON actual.table_schema = 'public'
     AND actual.table_name = expected.table_name
     AND actual.column_name = expected.column_name
    WHERE actual.column_name IS NULL
  ) THEN
    RAISE EXCEPTION
      'Sales Detail mutations require the inspected Sales, Customer, Employee, Product, and Price History columns';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'salesdetail'
      AND column_name = 'transno'
      AND data_type = 'character varying'
      AND character_maximum_length = 8
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'salesdetail'
      AND column_name = 'prodcode'
      AND data_type = 'character varying'
      AND character_maximum_length = 6
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'salesdetail'
      AND column_name = 'quantity'
      AND data_type = 'numeric'
      AND numeric_precision = 10
      AND numeric_scale = 2
      AND is_nullable = 'NO'
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'salesdetail'
      AND column_name = 'is_deleted'
      AND data_type = 'boolean'
      AND is_nullable = 'NO'
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'salesdetail'
      AND column_name = 'stamp'
  ) THEN
    RAISE EXCEPTION
      'Sales Detail requires transno, prodcode, numeric(10,2) quantity, is_deleted, and stamp columns';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sales'
      AND column_name = 'transno'
      AND data_type = 'character varying'
      AND character_maximum_length = 8
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sales'
      AND column_name = 'salesdate'
      AND data_type = 'date'
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'product'
      AND column_name = 'prodcode'
      AND data_type = 'character varying'
      AND character_maximum_length = 6
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'product'
      AND column_name = 'unit'
      AND data_type = 'character varying'
      AND character_maximum_length = 3
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'pricehist'
      AND column_name = 'effdate'
      AND data_type = 'date'
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'pricehist'
      AND column_name = 'unitprice'
      AND data_type = 'numeric'
      AND numeric_precision = 10
      AND numeric_scale = 2
  ) THEN
    RAISE EXCEPTION
      'Sales Detail mutations require the inspected transaction, product, and Price History data types';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.salesdetail'::regclass
      AND contype = 'p'
      AND pg_catalog.pg_get_constraintdef(oid) =
        'PRIMARY KEY (transno, prodcode)'
  ) THEN
    RAISE EXCEPTION
      'Sales Detail requires the (transno, prodcode) primary key';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.salesdetail'::regclass
      AND contype = 'f'
      AND confrelid = 'public.sales'::regclass
      AND pg_catalog.pg_get_constraintdef(oid) ILIKE
        'FOREIGN KEY (transno) REFERENCES sales%'
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.salesdetail'::regclass
      AND contype = 'f'
      AND confrelid = 'public.product'::regclass
      AND pg_catalog.pg_get_constraintdef(oid) ILIKE
        'FOREIGN KEY (prodcode) REFERENCES product%'
  ) THEN
    RAISE EXCEPTION
      'Sales Detail requires its transaction and product foreign keys';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.pricehist'::regclass
      AND contype = 'p'
      AND pg_catalog.pg_get_constraintdef(oid) =
        'PRIMARY KEY (effdate, prodcode)'
  ) THEN
    RAISE EXCEPTION
      'Price History requires the (effdate, prodcode) primary key';
  END IF;

  IF to_regprocedure('public.audit_stamp(text)') IS NULL
     OR to_regprocedure('public.trg_set_stamp()') IS NULL
     OR to_regprocedure('public.trg_audit_log()') IS NULL
     OR to_regprocedure('public.trg_block_hard_delete()') IS NULL THEN
    RAISE EXCEPTION
      'Sales Detail requires the existing audit, stamp, and hard-delete trigger functions';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      VALUES
        ('salesdetail_biu_stamp', 'trg_set_stamp', 'BEFORE INSERT OR UPDATE'),
        ('salesdetail_aiu_audit', 'trg_audit_log', 'AFTER INSERT OR UPDATE'),
        ('salesdetail_bd_block', 'trg_block_hard_delete', 'BEFORE DELETE'),
        ('salesdetail_bt_block', 'trg_block_hard_delete', 'BEFORE TRUNCATE')
    ) AS expected(trigger_name, function_name, trigger_event)
    LEFT JOIN pg_catalog.pg_trigger AS actual
      ON actual.tgrelid = 'public.salesdetail'::regclass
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
      'Sales Detail requires enabled audit, stamp, and hard-delete triggers';
  END IF;
END;
$salesdetail_preflight$;

CREATE OR REPLACE FUNCTION public.salesdetail_list_with_totals(
  p_transno text,
  p_status text,
  p_include_inactive_sale boolean
)
RETURNS TABLE (
  transno varchar(8),
  salesdate date,
  custname text,
  employeename text,
  sale_is_deleted boolean,
  prodcode varchar(6),
  product_description text,
  quantity text,
  unitprice text,
  line_total text,
  sale_total text,
  has_missing_active_price boolean,
  is_deleted boolean,
  stamp text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT
    sale.transno,
    sale.salesdate,
    COALESCE(NULLIF(pg_catalog.btrim(customer.custname), ''), 'Not provided'),
    COALESCE(
      NULLIF(pg_catalog.concat_ws(' ', employee.firstname, employee.lastname), ''),
      'Not provided'
    ),
    sale.is_deleted,
    detail.prodcode,
    product.description::text,
    detail.quantity::text,
    price.unitprice::text,
    (detail.quantity * price.unitprice)::text,
    CASE
      WHEN active_totals.has_missing_price THEN NULL
      ELSE COALESCE(active_totals.total, 0)::text
    END,
    active_totals.has_missing_price,
    detail.is_deleted,
    detail.stamp::text
  FROM public.sales AS sale
  LEFT JOIN public.customer AS customer
    ON customer.custno = sale.custno
  LEFT JOIN public.employee AS employee
    ON employee.empno = sale.empno
  CROSS JOIN LATERAL (
    SELECT
      COALESCE(
        pg_catalog.bool_or(line.quantity IS NULL OR historical_price.unitprice IS NULL),
        false
      ) AS has_missing_price,
      pg_catalog.sum(line.quantity * historical_price.unitprice) AS total
    FROM public.salesdetail AS line
    LEFT JOIN LATERAL (
      SELECT history.unitprice
      FROM public.pricehist AS history
      WHERE history.prodcode = line.prodcode
        AND history.effdate <= sale.salesdate
        AND history.is_deleted = false
      ORDER BY history.effdate DESC
      LIMIT 1
    ) AS historical_price ON true
    WHERE line.transno = sale.transno
      AND line.is_deleted = false
  ) AS active_totals
  LEFT JOIN public.salesdetail AS detail
    ON detail.transno = sale.transno
   AND (
     p_status = 'all'
     OR (p_status = 'active' AND detail.is_deleted = false)
     OR (p_status = 'inactive' AND detail.is_deleted = true)
   )
  LEFT JOIN public.product AS product
    ON product.prodcode = detail.prodcode
  LEFT JOIN LATERAL (
    SELECT history.unitprice
    FROM public.pricehist AS history
    WHERE history.prodcode = detail.prodcode
      AND history.effdate <= sale.salesdate
      AND history.is_deleted = false
    ORDER BY history.effdate DESC
    LIMIT 1
  ) AS price ON true
  WHERE p_transno ~ '^TR[0-9]{6}$'
    AND p_status IN ('all', 'active', 'inactive')
    AND p_include_inactive_sale IS NOT NULL
    AND (p_include_inactive_sale OR sale.is_deleted = false)
    AND sale.transno = p_transno
  ORDER BY detail.prodcode NULLS LAST;
$function$;

CREATE OR REPLACE FUNCTION public.salesdetail_product_options(
  p_transno text
)
RETURNS TABLE (
  prodcode varchar(6),
  description text,
  unit varchar(3),
  unitprice text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT
    product.prodcode,
    product.description::text,
    product.unit,
    price.unitprice::text
  FROM public.sales AS sale
  JOIN public.product AS product
    ON product.is_deleted = false
  LEFT JOIN LATERAL (
    SELECT history.unitprice
    FROM public.pricehist AS history
    WHERE history.prodcode = product.prodcode
      AND history.effdate <= sale.salesdate
      AND history.is_deleted = false
    ORDER BY history.effdate DESC
    LIMIT 1
  ) AS price ON true
  WHERE p_transno ~ '^TR[0-9]{6}$'
    AND sale.transno = p_transno
    AND sale.is_deleted = false
    AND NOT EXISTS (
      SELECT 1
      FROM public.salesdetail AS existing_detail
      WHERE existing_detail.transno = sale.transno
        AND existing_detail.prodcode = product.prodcode
    )
  ORDER BY product.prodcode;
$function$;

CREATE OR REPLACE FUNCTION public.mutate_salesdetail_with_actor(
  p_action text,
  p_transno text,
  p_prodcode text,
  p_quantity numeric,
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
  v_prodcode text := NULLIF(pg_catalog.btrim(p_prodcode), '');
  v_actor_name text := NULLIF(pg_catalog.btrim(p_actor_name), '');
  v_sale_is_deleted boolean;
  v_product_is_deleted boolean;
  v_salesdate date;
  v_rows integer;
BEGIN
  IF v_actor_name IS NULL
     OR pg_catalog.lower(v_actor_name) = 'authenticator'
     OR pg_catalog.char_length(v_actor_name) > 30
     OR p_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'A verified Sales Detail actor name is required'
      USING ERRCODE = '22023';
  END IF;

  IF v_action IS NULL
     OR v_action NOT IN ('add', 'edit', 'delete', 'restore') THEN
    RAISE EXCEPTION 'Unsupported Sales Detail action'
      USING ERRCODE = '22023';
  END IF;

  IF v_transno IS NULL
     OR v_transno !~ '^TR[0-9]{6}$'
     OR v_prodcode IS NULL
     OR pg_catalog.char_length(v_prodcode) > 6 THEN
    RAISE EXCEPTION 'Invalid Sales Detail key'
      USING ERRCODE = '22023';
  END IF;

  IF v_action IN ('add', 'edit') THEN
    IF p_quantity IS NULL
       OR p_quantity < 0
       OR p_quantity > 99999999.99
       OR p_quantity <> pg_catalog.trunc(p_quantity, 2) THEN
      RAISE EXCEPTION 'Quantity must be between 0 and 99999999.99 with at most two decimal places'
        USING ERRCODE = '22023';
    END IF;
  ELSIF p_quantity IS NOT NULL THEN
    RAISE EXCEPTION 'Quantity is not accepted for this Sales Detail action'
      USING ERRCODE = '22023';
  END IF;

  SELECT sale.is_deleted, sale.salesdate
    INTO v_sale_is_deleted, v_salesdate
    FROM public.sales AS sale
   WHERE sale.transno = v_transno
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sales transaction was not found'
      USING ERRCODE = '23503';
  END IF;
  IF v_sale_is_deleted THEN
    RAISE EXCEPTION 'Sales Details cannot be changed for an inactive sale'
      USING ERRCODE = '23514';
  END IF;

  IF v_action IN ('add', 'restore') THEN
    SELECT product.is_deleted
      INTO v_product_is_deleted
      FROM public.product AS product
     WHERE product.prodcode = v_prodcode
     FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product was not found'
        USING ERRCODE = '23503';
    END IF;
    IF v_product_is_deleted THEN
      RAISE EXCEPTION 'Product is inactive'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF v_action IN ('add', 'edit') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.pricehist AS history
      WHERE history.prodcode = v_prodcode
        AND history.effdate <= v_salesdate
        AND history.is_deleted = false
    ) THEN
      RAISE EXCEPTION 'No eligible historical price is available for this Sales transaction'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

  IF v_action = 'add' THEN
    INSERT INTO public.salesdetail (transno, prodcode, quantity)
    VALUES (v_transno, v_prodcode, p_quantity);
    RETURN true;
  ELSIF v_action = 'edit' THEN
    UPDATE public.salesdetail
       SET quantity = p_quantity
     WHERE transno = v_transno
       AND prodcode = v_prodcode
       AND is_deleted = false;
  ELSIF v_action = 'delete' THEN
    UPDATE public.salesdetail
       SET is_deleted = true
     WHERE transno = v_transno
       AND prodcode = v_prodcode
       AND is_deleted = false;
  ELSE
    UPDATE public.salesdetail
       SET is_deleted = false
     WHERE transno = v_transno
       AND prodcode = v_prodcode
       AND is_deleted = true;
  END IF;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$function$;

REVOKE ALL ON TABLE public.salesdetail
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (transno, prodcode, quantity, is_deleted, stamp)
  ON TABLE public.salesdetail TO service_role;
GRANT INSERT (transno, prodcode, quantity)
  ON TABLE public.salesdetail TO service_role;
GRANT UPDATE (quantity, is_deleted)
  ON TABLE public.salesdetail TO service_role;
REVOKE DELETE, TRUNCATE ON TABLE public.salesdetail
  FROM service_role;

GRANT SELECT (transno, salesdate, custno, empno, is_deleted)
  ON TABLE public.sales TO service_role;
GRANT UPDATE (is_deleted)
  ON TABLE public.sales TO service_role;
GRANT SELECT (custno, custname)
  ON TABLE public.customer TO service_role;
GRANT SELECT (empno, firstname, lastname)
  ON TABLE public.employee TO service_role;
GRANT SELECT (prodcode, description, unit, is_deleted)
  ON TABLE public.product TO service_role;
GRANT UPDATE (is_deleted)
  ON TABLE public.product TO service_role;
GRANT SELECT (prodcode, effdate, unitprice, is_deleted)
  ON TABLE public.pricehist TO service_role;
GRANT INSERT ON TABLE public.audit_log TO service_role;

REVOKE ALL ON FUNCTION public.salesdetail_list_with_totals(text, text, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.salesdetail_product_options(text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mutate_salesdetail_with_actor(text, text, text, numeric, uuid, text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.salesdetail_list_with_totals(text, text, boolean)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.salesdetail_product_options(text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.mutate_salesdetail_with_actor(text, text, text, numeric, uuid, text)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
