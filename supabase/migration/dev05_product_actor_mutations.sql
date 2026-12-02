DROP VIEW public.product_active;

ALTER TABLE public.product
    ALTER COLUMN stamp TYPE TEXT;

CREATE VIEW public.product_active AS
SELECT prodcode, description, unit, is_deleted, stamp
FROM public.product
WHERE NOT is_deleted;

ALTER VIEW public.product_active OWNER TO postgres;

GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
    ON TABLE public.product_active
    TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.mutate_product_with_actor(
    p_action TEXT,
    p_prodcode TEXT,
    p_actor_name TEXT,
    p_description TEXT DEFAULT NULL,
    p_unit TEXT DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_actor_name TEXT := NULLIF(btrim(p_actor_name), '');
    v_prodcode TEXT := NULLIF(btrim(p_prodcode), '');
    v_description TEXT := NULLIF(btrim(p_description), '');
    v_unit TEXT := NULLIF(btrim(p_unit), '');
    v_rows INTEGER;
BEGIN
    IF v_actor_name IS NULL OR lower(v_actor_name) = 'authenticator' THEN
        RAISE EXCEPTION 'A verified Product actor name is required'
            USING ERRCODE = '22023';
    END IF;
    IF p_action IS NULL OR p_action NOT IN ('add', 'edit') THEN
        RAISE EXCEPTION 'Unsupported Product mutation'
            USING ERRCODE = '22023';
    END IF;
    IF v_prodcode IS NULL OR char_length(v_prodcode) > 6 THEN
        RAISE EXCEPTION 'Invalid Product Code'
            USING ERRCODE = '22023';
    END IF;
    IF v_description IS NOT NULL AND char_length(v_description) > 30 THEN
        RAISE EXCEPTION 'Invalid Product Description'
            USING ERRCODE = '22023';
    END IF;
    IF v_unit IS NOT NULL AND v_unit NOT IN ('pc', 'ea', 'mtr', 'pkg', 'ltr') THEN
        RAISE EXCEPTION 'Invalid Product Unit'
            USING ERRCODE = '22023';
    END IF;

    PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

    IF p_action = 'add' THEN
        INSERT INTO public.product (prodcode, description, unit)
        VALUES (v_prodcode, v_description, v_unit);
        RETURN TRUE;
    END IF;

    UPDATE public.product
    SET description = v_description, unit = v_unit
    WHERE prodcode = v_prodcode AND is_deleted = FALSE;

    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.mutate_product_with_actor(TEXT, TEXT, TEXT, TEXT, TEXT)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_product_with_actor(TEXT, TEXT, TEXT, TEXT, TEXT)
    TO service_role;

GRANT INSERT (prodcode, description, unit)
    ON TABLE public.product TO service_role;
GRANT UPDATE (description, unit)
    ON TABLE public.product TO service_role;
GRANT SELECT (prodcode, is_deleted)
    ON TABLE public.product TO service_role;
GRANT INSERT ON TABLE public.audit_log TO service_role;

NOTIFY pgrst, 'reload schema';
