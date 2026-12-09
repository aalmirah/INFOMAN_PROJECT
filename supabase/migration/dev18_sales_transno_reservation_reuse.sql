BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.sales') IS NULL
     OR to_regclass('public.sales_transno_reservations') IS NULL THEN
    RAISE EXCEPTION
      'Sales Trans No reservation reuse requires sales and sales_transno_reservations';
  END IF;
END;
$preflight$;

-- A shared transaction lock serializes reservation, release, and sale commit.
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

  PERFORM pg_catalog.pg_advisory_xact_lock(1947392201, 1);

  DELETE FROM public.sales_transno_reservations
  WHERE created_at < pg_catalog.clock_timestamp() - interval '1 hour';

  SELECT reservation.transno
    INTO v_transno
    FROM public.sales_transno_reservations AS reservation
   WHERE reservation.auth_user_id = p_auth_user_id
   LIMIT 1;
  IF FOUND THEN
    RETURN v_transno;
  END IF;

  SELECT COALESCE(MAX(substring(transno FROM 3)::bigint), 0)
    INTO v_next
    FROM public.sales
   WHERE transno ~ '^TR[0-9]{6}$';
  v_next := v_next + 1;

  LOOP
    IF v_next > 999999 THEN
      RAISE EXCEPTION 'Sales transaction number limit reached'
        USING ERRCODE = '22003';
    END IF;

    v_transno := 'TR' || pg_catalog.lpad(v_next::text, 6, '0');
    EXIT WHEN NOT EXISTS (
      SELECT 1
      FROM public.sales
      WHERE transno = v_transno
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.sales_transno_reservations
      WHERE transno = v_transno
    );

    v_next := v_next + 1;
  END LOOP;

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

  PERFORM pg_catalog.pg_advisory_xact_lock(1947392201, 1);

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

  PERFORM pg_catalog.pg_advisory_xact_lock(1947392201, 1);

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

REVOKE ALL ON FUNCTION public.reserve_sale_transno(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_sale_transno(text, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mutate_sale_with_actor(text, date, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;

GRANT SELECT (created_at)
  ON TABLE public.sales_transno_reservations TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_sale_transno(uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.release_sale_transno(text, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.mutate_sale_with_actor(text, date, text, text, uuid, text)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
