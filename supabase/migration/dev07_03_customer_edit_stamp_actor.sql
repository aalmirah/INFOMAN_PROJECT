-- Customer edit RPC keeps the authenticated server actor available to the
-- existing stamp and audit triggers within the same database transaction.
-- Review and apply this migration before deploying the matching API route.
CREATE OR REPLACE FUNCTION public.edit_customer_with_actor(
  p_custno text,
  p_custname text,
  p_address text,
  p_payterm text,
  p_actor_name text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_actor_name text := NULLIF(pg_catalog.btrim(p_actor_name), '');
BEGIN
  IF v_actor_name IS NULL THEN
    RAISE EXCEPTION 'Customer edit actor name is required.'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

  UPDATE public.customer AS c
  SET custname = p_custname,
      address = p_address,
      payterm = p_payterm
  WHERE c.custno = p_custno
    AND c.is_deleted IS FALSE;

  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.edit_customer_with_actor(text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edit_customer_with_actor(text, text, text, text, text)
  TO service_role;
