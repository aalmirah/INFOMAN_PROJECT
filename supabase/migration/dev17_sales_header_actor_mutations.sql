BEGIN;

DO $sales_preflight$
BEGIN
  IF to_regclass('public.sales') IS NULL
     OR to_regclass('public.salesdetail') IS NULL
     OR to_regclass('public.customer') IS NULL
     OR to_regclass('public.employee') IS NULL
     OR to_regclass('public.pricehist') IS NULL THEN
    RAISE EXCEPTION
      'Sales header mutations require sales, salesdetail, customer, employee, and pricehist';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sales'
      AND column_name = 'transno'
      AND data_type = 'character varying'
      AND character_maximum_length = 8
  ) THEN
    RAISE EXCEPTION 'public.sales.transno must be varchar(8)';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.sales
    WHERE transno !~ '^TR[0-9]{6}$'
  ) THEN
    RAISE EXCEPTION
      'Sales transaction numbers must use the TR prefix and six-digit suffix';
  END IF;
END;
$sales_preflight$;

DO $salesdetail_quantity_preflight$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.salesdetail
    WHERE quantity IS NULL
  ) THEN
    RAISE EXCEPTION
      'Cannot require salesdetail.quantity: existing rows contain NULL quantities. Resolve them before applying this migration';
  END IF;
END;
$salesdetail_quantity_preflight$;

ALTER TABLE public.salesdetail
  ALTER COLUMN quantity SET NOT NULL;

CREATE SEQUENCE public.sales_transno_seq
  AS bigint
  MINVALUE 1
  MAXVALUE 999999
  NO CYCLE;

DO $sales_sequence_init$
DECLARE
  v_highest bigint;
BEGIN
  SELECT COALESCE(MAX(substring(transno FROM 3)::bigint), 0)
    INTO v_highest
    FROM public.sales
   WHERE transno ~ '^TR[0-9]{6}$';

  IF v_highest >= 999999 THEN
    PERFORM setval('public.sales_transno_seq', 999999, true);
  ELSE
    PERFORM setval('public.sales_transno_seq', v_highest + 1, false);
  END IF;
END;
$sales_sequence_init$;

CREATE TABLE public.sales_transno_reservations (
  transno varchar(8) PRIMARY KEY,
  auth_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX sales_transno_reservations_auth_user_idx
  ON public.sales_transno_reservations (auth_user_id);
CREATE INDEX sales_transno_reservations_created_at_idx
  ON public.sales_transno_reservations (created_at);

REVOKE ALL ON TABLE public.sales_transno_reservations
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (transno, auth_user_id)
  ON TABLE public.sales_transno_reservations TO service_role;
GRANT INSERT (transno, auth_user_id)
  ON TABLE public.sales_transno_reservations TO service_role;
GRANT DELETE
  ON TABLE public.sales_transno_reservations TO service_role;

REVOKE ALL ON SEQUENCE public.sales_transno_seq
  FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SEQUENCE public.sales_transno_seq TO service_role;

GRANT SELECT (transno, salesdate, custno, empno, is_deleted)
  ON TABLE public.sales TO service_role;
GRANT SELECT (stamp)
  ON TABLE public.sales TO service_role;
GRANT INSERT (transno, salesdate, custno, empno)
  ON TABLE public.sales TO service_role;
GRANT SELECT (custno, custname, is_deleted)
  ON TABLE public.customer TO service_role;
GRANT SELECT (empno, firstname, lastname, is_deleted)
  ON TABLE public.employee TO service_role;
GRANT SELECT (transno, prodcode, quantity, is_deleted)
  ON TABLE public.salesdetail TO service_role;
GRANT SELECT (prodcode, effdate, unitprice, is_deleted)
  ON TABLE public.pricehist TO service_role;
GRANT INSERT ON TABLE public.audit_log TO service_role;

CREATE OR REPLACE FUNCTION public.sales_list_with_totals(
  p_search text,
  p_status text
)
RETURNS TABLE (
  transno varchar(8),
  salesdate date,
  custname text,
  employeename text,
  total numeric,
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
    CASE
      WHEN calculated_total.has_incomplete_detail THEN NULL
      ELSE COALESCE(calculated_total.total, 0)
    END,
    sale.is_deleted,
    sale.stamp::text
  FROM public.sales AS sale
  LEFT JOIN public.customer AS customer ON customer.custno = sale.custno
  LEFT JOIN public.employee AS employee ON employee.empno = sale.empno
  LEFT JOIN LATERAL (
    SELECT
      COALESCE(
        pg_catalog.bool_or(detail.quantity IS NULL OR price.unitprice IS NULL),
        false
      )
        AS has_incomplete_detail,
      pg_catalog.sum(detail.quantity * price.unitprice) AS total
    FROM public.salesdetail AS detail
    LEFT JOIN LATERAL (
      SELECT history.unitprice
      FROM public.pricehist AS history
      WHERE history.prodcode = detail.prodcode
        AND history.effdate <= sale.salesdate
        AND history.is_deleted = false
      ORDER BY history.effdate DESC
      LIMIT 1
    ) AS price ON true
    WHERE detail.transno = sale.transno
      AND detail.is_deleted = false
  ) AS calculated_total ON true
  WHERE
    p_status IN ('all', 'active', 'inactive')
    AND (
      p_status = 'all'
      OR (p_status = 'active' AND sale.is_deleted = false)
      OR (p_status = 'inactive' AND sale.is_deleted = true)
    )
    AND (
      NULLIF(pg_catalog.btrim(p_search), '') IS NULL
      OR sale.transno ILIKE '%' || pg_catalog.btrim(p_search) || '%'
      OR customer.custname ILIKE '%' || pg_catalog.btrim(p_search) || '%'
      OR employee.firstname ILIKE '%' || pg_catalog.btrim(p_search) || '%'
      OR employee.lastname ILIKE '%' || pg_catalog.btrim(p_search) || '%'
      OR pg_catalog.concat_ws(' ', employee.firstname, employee.lastname)
        ILIKE '%' || pg_catalog.btrim(p_search) || '%'
    )
  ORDER BY sale.salesdate DESC NULLS LAST, sale.transno DESC;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_sale_transno(
  p_auth_user_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_next bigint;
  v_transno text;
BEGIN
  IF p_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'A verified Sales user is required'
      USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.sales_transno_reservations
  WHERE created_at < pg_catalog.clock_timestamp() - interval '1 hour';

  v_next := nextval('public.sales_transno_seq'::regclass);
  IF v_next > 999999 THEN
    RAISE EXCEPTION 'Sales transaction number limit reached'
      USING ERRCODE = '22003';
  END IF;

  v_transno := 'TR' || pg_catalog.lpad(v_next::text, 6, '0');
  INSERT INTO public.sales_transno_reservations (transno, auth_user_id)
  VALUES (v_transno, p_auth_user_id);
  RETURN v_transno;
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_sale_transno(
  p_transno text,
  p_auth_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_transno text := NULLIF(pg_catalog.btrim(p_transno), '');
BEGIN
  IF v_transno IS NULL OR v_transno !~ '^TR[0-9]{6}$'
     OR p_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid Sales transaction reservation'
      USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.sales_transno_reservations
  WHERE transno = v_transno
    AND auth_user_id = p_auth_user_id;
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mutate_sale_with_actor(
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
  v_transno text := NULLIF(pg_catalog.btrim(p_transno), '');
  v_custno text := NULLIF(pg_catalog.btrim(p_custno), '');
  v_empno text := NULLIF(pg_catalog.btrim(p_empno), '');
  v_actor_name text := NULLIF(pg_catalog.btrim(p_actor_name), '');
  v_reserved_transno text;
BEGIN
  IF v_actor_name IS NULL OR pg_catalog.lower(v_actor_name) = 'authenticator'
     OR p_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'A verified Sales actor is required'
      USING ERRCODE = '22023';
  END IF;
  IF v_transno IS NULL OR v_transno !~ '^TR[0-9]{6}$'
     OR p_salesdate IS NULL
     OR v_custno IS NULL OR pg_catalog.char_length(v_custno) > 5
     OR v_empno IS NULL OR pg_catalog.char_length(v_empno) > 5 THEN
    RAISE EXCEPTION 'Invalid Sales header fields'
      USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.customer
  WHERE custno = v_custno
    AND is_deleted = false;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer is not active'
      USING ERRCODE = '23503';
  END IF;

  PERFORM 1
  FROM public.employee
  WHERE empno = v_empno
    AND is_deleted = false;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Employee is not active'
      USING ERRCODE = '23503';
  END IF;

  DELETE FROM public.sales_transno_reservations
  WHERE transno = v_transno
    AND auth_user_id = p_auth_user_id
  RETURNING transno INTO v_reserved_transno;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction number reservation is missing'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.set_config('app.username', v_actor_name, true);
  INSERT INTO public.sales (transno, salesdate, custno, empno)
  VALUES (v_reserved_transno, p_salesdate, v_custno, v_empno);
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.sales_list_with_totals(text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_sale_transno(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_sale_transno(text, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mutate_sale_with_actor(text, date, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.sales_list_with_totals(text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_sale_transno(uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.release_sale_transno(text, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.mutate_sale_with_actor(text, date, text, text, uuid, text)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
