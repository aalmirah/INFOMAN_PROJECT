CREATE OR REPLACE FUNCTION public.trg_check_children() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
    v_n INT := 0;
BEGIN
    IF NOT (NEW.is_deleted AND NOT OLD.is_deleted) THEN
        RETURN NEW;
    END IF;

    CASE TG_TABLE_NAME
        WHEN 'employee' THEN
            SELECT count(*) INTO v_n FROM (
                SELECT 1 FROM jobhistory WHERE empno = OLD.empno AND NOT is_deleted
                UNION ALL
                SELECT 1 FROM sales      WHERE empno = OLD.empno AND NOT is_deleted) c;
        WHEN 'department' THEN
            SELECT count(*) INTO v_n FROM jobhistory
             WHERE deptcode = OLD.deptcode AND NOT is_deleted;
        WHEN 'job' THEN
            SELECT count(*) INTO v_n FROM jobhistory
             WHERE jobcode = OLD.jobcode AND NOT is_deleted;
        WHEN 'customer' THEN
            SELECT count(*) INTO v_n FROM sales
             WHERE custno = OLD.custno AND NOT is_deleted;
        WHEN 'sales' THEN
            SELECT count(*) INTO v_n FROM (
                SELECT 1 FROM salesdetail WHERE transno = OLD.transno AND NOT is_deleted
                UNION ALL
                SELECT 1 FROM payment     WHERE transno = OLD.transno AND NOT is_deleted) c;
        WHEN 'product' THEN
            v_n := 0;
        ELSE
            NULL;
    END CASE;

    IF v_n > 0 THEN
        RAISE EXCEPTION 'Cannot delete % row: % active related record(s) still exist.', TG_TABLE_NAME, v_n;
    END IF;
    RETURN NEW;
END;
$$;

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
    IF p_action IS NULL OR p_action NOT IN ('add', 'edit', 'delete', 'restore') THEN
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
    ELSIF p_action = 'edit' THEN
        UPDATE public.product
        SET description = v_description, unit = v_unit
        WHERE prodcode = v_prodcode AND is_deleted = FALSE;
    ELSE
        UPDATE public.product
        SET is_deleted = (p_action = 'delete')
        WHERE prodcode = v_prodcode AND is_deleted = (p_action = 'restore');
    END IF;

    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.mutate_product_with_actor(TEXT, TEXT, TEXT, TEXT, TEXT)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_product_with_actor(TEXT, TEXT, TEXT, TEXT, TEXT)
    TO service_role;

NOTIFY pgrst, 'reload schema';
