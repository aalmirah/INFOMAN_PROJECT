
DROP VIEW public.customer_active;

ALTER TABLE public.customer
    ALTER COLUMN stamp TYPE TEXT;

ALTER TABLE public.audit_log
    ALTER COLUMN action_by TYPE TEXT;

CREATE VIEW public.customer_active AS
SELECT custno, custname, address, payterm, is_deleted, stamp
FROM public.customer
WHERE NOT is_deleted;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.customer
    FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.customer TO service_role;

CREATE OR REPLACE FUNCTION public.trg_set_stamp() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
    v_actor_name TEXT;
BEGIN
    IF TG_TABLE_NAME = 'customer' THEN
        v_actor_name := NULLIF(btrim(current_setting('app.username', true)), '');
        IF v_actor_name IS NULL OR lower(v_actor_name) = 'authenticator' THEN
            RAISE EXCEPTION 'Customer actor name is required'
                USING ERRCODE = '22023';
        END IF;
    END IF;

    IF TG_OP = 'INSERT' THEN
        NEW.stamp := audit_stamp('ADD');
    ELSIF (to_jsonb(OLD) - 'stamp') = (to_jsonb(NEW) - 'stamp') THEN
        NEW.stamp := OLD.stamp;
    ELSIF NOT OLD.is_deleted AND NEW.is_deleted THEN
        NEW.stamp := audit_stamp('DELETE');
    ELSIF OLD.is_deleted AND NOT NEW.is_deleted THEN
        NEW.stamp := audit_stamp('RESTORE');
    ELSE
        NEW.stamp := audit_stamp('EDIT');
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.mutate_customer_with_actor(
    p_action TEXT,
    p_custno TEXT,
    p_actor_name TEXT,
    p_custname TEXT DEFAULT NULL,
    p_address TEXT DEFAULT NULL,
    p_payterm TEXT DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_actor_name TEXT := NULLIF(btrim(p_actor_name), '');
    v_custno TEXT := NULLIF(btrim(p_custno), '');
    v_custname TEXT := NULLIF(btrim(p_custname), '');
    v_address TEXT := NULLIF(btrim(p_address), '');
    v_payterm TEXT := NULLIF(btrim(p_payterm), '');
    v_rows INTEGER;
BEGIN
    IF v_actor_name IS NULL OR lower(v_actor_name) = 'authenticator' THEN
        RAISE EXCEPTION 'A verified customer actor name is required'
            USING ERRCODE = '22023';
    END IF;
    IF p_action IS NULL OR p_action NOT IN ('add', 'edit', 'delete', 'restore') THEN
        RAISE EXCEPTION 'Unsupported customer mutation'
            USING ERRCODE = '22023';
    END IF;
    IF v_custno IS NULL OR char_length(v_custno) > 5 THEN
        RAISE EXCEPTION 'Invalid customer number'
            USING ERRCODE = '22023';
    END IF;
    IF p_action IN ('add', 'edit') AND (
        v_custname IS NULL OR char_length(v_custname) > 20 OR
        v_address IS NULL OR char_length(v_address) > 50 OR
        v_payterm IS NULL OR v_payterm NOT IN ('COD', '30D', '45D')
    ) THEN
        RAISE EXCEPTION 'Invalid customer details'
            USING ERRCODE = '22023';
    END IF;

    PERFORM pg_catalog.set_config('app.username', v_actor_name, true);

    IF p_action = 'add' THEN
        INSERT INTO public.customer (custno, custname, address, payterm)
        VALUES (v_custno, v_custname, v_address, v_payterm);
        RETURN TRUE;
    ELSIF p_action = 'edit' THEN
        UPDATE public.customer
        SET custname = v_custname, address = v_address, payterm = v_payterm
        WHERE custno = v_custno AND is_deleted = FALSE;
    ELSE
        UPDATE public.customer
        SET is_deleted = (p_action = 'delete')
        WHERE custno = v_custno AND is_deleted = (p_action = 'restore');
    END IF;

    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.mutate_customer_with_actor(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_customer_with_actor(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT)
    TO service_role;

NOTIFY pgrst, 'reload schema';
