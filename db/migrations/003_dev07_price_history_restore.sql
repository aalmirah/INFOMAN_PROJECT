BEGIN;
DO $preflight$
BEGIN
    IF to_regprocedure(
        'public.mutate_pricehist_with_actor(text, text, date, date, numeric, text)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'DEV-07 restore requires the existing mutate_pricehist_with_actor function';
    END IF;
END;
$preflight$;

CREATE OR REPLACE FUNCTION public.mutate_pricehist_with_actor(
    p_action TEXT,
    p_prodcode TEXT,
    p_source_effdate DATE,
    p_target_effdate DATE,
    p_unit_price NUMERIC,
    p_actor_name TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_actor_name TEXT := NULLIF(btrim(p_actor_name), '');
    v_prodcode TEXT := NULLIF(btrim(p_prodcode), '');
    v_rows INTEGER;
BEGIN
    IF v_actor_name IS NULL OR lower(v_actor_name) = 'authenticator' THEN
        RAISE EXCEPTION 'A verified Price History actor name is required'
            USING ERRCODE = '22023';
    END IF;
    IF p_action IS NULL OR p_action NOT IN ('add', 'edit', 'delete', 'restore') THEN
        RAISE EXCEPTION 'Unsupported Price History mutation'
            USING ERRCODE = '22023';
    END IF;
    IF v_prodcode IS NULL OR char_length(v_prodcode) > 6 THEN
        RAISE EXCEPTION 'Invalid Product Code'
            USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.product
        WHERE prodcode = v_prodcode
          AND is_deleted = FALSE
    ) THEN
        RETURN FALSE;
    END IF;

    PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

    IF p_action = 'add' THEN
        IF p_source_effdate IS NOT NULL
           OR p_target_effdate IS NULL
           OR p_unit_price IS NULL
           OR p_unit_price <= 0
           OR p_unit_price > 99999999.99
           OR p_unit_price <> trunc(p_unit_price, 2) THEN
            RAISE EXCEPTION 'Invalid Price History fields'
                USING ERRCODE = '22023';
        END IF;

        INSERT INTO public.pricehist (effdate, prodcode, unitprice)
        VALUES (p_target_effdate, v_prodcode, p_unit_price);
        RETURN TRUE;
    ELSIF p_action = 'edit' THEN
        IF p_source_effdate IS NULL
           OR p_target_effdate IS NULL
           OR p_unit_price IS NULL
           OR p_unit_price <= 0
           OR p_unit_price > 99999999.99
           OR p_unit_price <> trunc(p_unit_price, 2) THEN
            RAISE EXCEPTION 'Invalid Price History fields'
                USING ERRCODE = '22023';
        END IF;

        UPDATE public.pricehist
        SET effdate = p_target_effdate,
            unitprice = p_unit_price
        WHERE prodcode = v_prodcode
          AND effdate = p_source_effdate
          AND is_deleted = FALSE;
    ELSIF p_action IN ('delete', 'restore') THEN
        IF p_source_effdate IS NULL
           OR p_target_effdate IS NOT NULL
           OR p_unit_price IS NOT NULL THEN
            RAISE EXCEPTION 'Invalid Price History fields'
                USING ERRCODE = '22023';
        END IF;

        UPDATE public.pricehist
        SET is_deleted = (p_action = 'delete')
        WHERE prodcode = v_prodcode
          AND effdate = p_source_effdate
          AND is_deleted = (p_action = 'restore');
    END IF;

    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows > 0;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;