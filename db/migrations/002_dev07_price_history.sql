BEGIN;
DO $preflight$
BEGIN
    IF to_regclass('public.pricehist') IS NULL
       OR to_regclass('public.product') IS NULL
       OR to_regclass('public.audit_log') IS NULL THEN
        RAISE EXCEPTION
            'DEV-07 requires public.pricehist, public.product, and public.audit_log';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'pricehist'
          AND column_name = 'effdate'
    ) OR NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'pricehist'
          AND column_name = 'prodcode'
    ) OR NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'pricehist'
          AND column_name = 'unitprice'
    ) OR NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'product'
          AND column_name = 'is_deleted'
    ) OR NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'pricehist'
          AND column_name = 'is_deleted'
    ) OR NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'pricehist'
          AND column_name = 'stamp'
    ) THEN
        RAISE EXCEPTION
            'DEV-07 requires pricehist.is_deleted and pricehist.stamp';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.pricehist
        WHERE unitprice IS NULL OR unitprice <= 0
    ) THEN
        RAISE EXCEPTION
            'DEV-07 cannot enforce Price History price constraints while invalid rows exist';
    END IF;
END;
$preflight$;

-- Recreate the SELECT * view around the type change and restore its owner and ACL.
DO $pricehist_stamp$
DECLARE
    v_view_exists BOOLEAN := FALSE;
    v_view_kind TEXT;
    v_view_owner OID;
    v_execution_role OID;
    v_execution_role_is_superuser BOOLEAN;
    v_view_acl ACLITEM[];
    v_new_view_acl ACLITEM[];
    v_grantee OID;
    v_grantee_name TEXT;
    v_grantee_sql TEXT;
    v_owner_name TEXT;
    v_privilege RECORD;
BEGIN
    SELECT oid, rolsuper
      INTO v_execution_role, v_execution_role_is_superuser
      FROM pg_roles
     WHERE rolname = current_user;
    IF v_execution_role IS NULL THEN
        RAISE EXCEPTION 'Could not resolve the migration execution role';
    END IF;

    SELECT c.relkind::TEXT, c.relowner, c.relacl
      INTO v_view_kind, v_view_owner, v_view_acl
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname = 'pricehist_active';
    v_view_exists := FOUND;

    IF v_view_exists THEN
        IF v_view_kind <> 'v' THEN
            RAISE EXCEPTION 'public.pricehist_active exists but is not a view';
        END IF;
        IF NOT v_execution_role_is_superuser
           AND v_execution_role <> v_view_owner THEN
            RAISE EXCEPTION
                'Run DEV-07 as the pricehist_active owner or a superuser to preserve its owner and ACL';
        END IF;
        IF NOT has_schema_privilege(current_user, 'public', 'CREATE') THEN
            RAISE EXCEPTION
                'The migration execution role needs CREATE on public to recreate pricehist_active';
        END IF;
        IF NOT has_schema_privilege(v_view_owner, 'public', 'CREATE') THEN
            RAISE EXCEPTION
                'The original pricehist_active owner needs CREATE on public to restore ownership';
        END IF;
        SELECT rolname
          INTO v_owner_name
          FROM pg_roles
         WHERE oid = v_view_owner;
        IF v_owner_name IS NULL THEN
            RAISE EXCEPTION 'Could not resolve the pricehist_active owner';
        END IF;
        DROP VIEW public.pricehist_active;
    END IF;

    ALTER TABLE public.pricehist
        ALTER COLUMN unitprice SET NOT NULL,
        ALTER COLUMN stamp TYPE TEXT;

    CREATE VIEW public.pricehist_active AS
    SELECT * FROM public.pricehist WHERE NOT is_deleted;

    IF v_view_exists THEN
        EXECUTE format(
            'ALTER VIEW public.pricehist_active OWNER TO %I',
            v_owner_name
        );

        SELECT c.relacl
          INTO v_new_view_acl
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
           AND c.relname = 'pricehist_active';

        IF v_new_view_acl IS NOT NULL THEN
            FOR v_grantee IN
                SELECT DISTINCT acl.grantee
                  FROM aclexplode(v_new_view_acl) AS acl
                 WHERE acl.grantee <> v_view_owner
            LOOP
                IF v_grantee = 0 THEN
                    v_grantee_sql := 'PUBLIC';
                ELSE
                    v_grantee_name := pg_get_userbyid(v_grantee);
                    IF v_grantee_name IS NULL THEN
                        RAISE EXCEPTION 'Could not resolve a pricehist_active ACL role';
                    END IF;
                    v_grantee_sql := format('%I', v_grantee_name);
                END IF;
                EXECUTE format(
                    'REVOKE ALL PRIVILEGES ON TABLE public.pricehist_active FROM %s',
                    v_grantee_sql
                );
            END LOOP;
        END IF;

        FOR v_privilege IN
            SELECT acl.grantee,
                   acl.privilege_type,
                   bool_or(acl.is_grantable) AS is_grantable
              FROM aclexplode(v_view_acl) AS acl
             WHERE acl.grantee <> v_view_owner
             GROUP BY acl.grantee, acl.privilege_type
        LOOP
            IF v_privilege.grantee = 0 THEN
                v_grantee_sql := 'PUBLIC';
            ELSE
                v_grantee_name := pg_get_userbyid(v_privilege.grantee);
                IF v_grantee_name IS NULL THEN
                    RAISE EXCEPTION 'Could not resolve a pricehist_active ACL role';
                END IF;
                v_grantee_sql := format('%I', v_grantee_name);
            END IF;
            EXECUTE format(
                'GRANT %s ON TABLE public.pricehist_active TO %s%s',
                v_privilege.privilege_type,
                v_grantee_sql,
                CASE WHEN v_privilege.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END
            );
        END LOOP;

    END IF;
END;
$pricehist_stamp$;

DO $price_constraint$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.pricehist'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%unitprice%>%0%'
    ) THEN
        ALTER TABLE public.pricehist
            ADD CONSTRAINT pricehist_unitprice_positive_ck
            CHECK (unitprice > 0);
    END IF;
END;
$price_constraint$;

CREATE OR REPLACE VIEW public.product_current_prices
WITH (security_invoker = true)
AS
SELECT DISTINCT ON (prodcode) prodcode, effdate, unitprice
FROM public.pricehist
WHERE NOT is_deleted
  AND effdate <= CURRENT_DATE
ORDER BY prodcode, effdate DESC;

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
    IF p_action IS NULL OR p_action NOT IN ('add', 'edit', 'delete') THEN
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
    ELSE
        IF p_source_effdate IS NULL
           OR p_target_effdate IS NOT NULL
           OR p_unit_price IS NOT NULL THEN
            RAISE EXCEPTION 'Invalid Price History fields'
                USING ERRCODE = '22023';
        END IF;

        UPDATE public.pricehist
        SET is_deleted = TRUE
        WHERE prodcode = v_prodcode
          AND effdate = p_source_effdate
          AND is_deleted = FALSE;
    END IF;

    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.mutate_pricehist_with_actor(
    TEXT, TEXT, DATE, DATE, NUMERIC, TEXT
) FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE public.pricehist FROM PUBLIC;

DO $permissions$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.mutate_pricehist_with_actor(TEXT, TEXT, DATE, DATE, NUMERIC, TEXT) FROM anon';
        EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public.pricehist FROM anon';
        EXECUTE 'REVOKE SELECT (effdate, prodcode, unitprice, is_deleted, stamp), INSERT (effdate, prodcode, unitprice, is_deleted, stamp), UPDATE (effdate, prodcode, unitprice, is_deleted, stamp), REFERENCES (effdate, prodcode, unitprice, is_deleted, stamp) ON TABLE public.pricehist FROM anon';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.mutate_pricehist_with_actor(TEXT, TEXT, DATE, DATE, NUMERIC, TEXT) FROM authenticated';
        EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public.pricehist FROM authenticated';
        EXECUTE 'REVOKE SELECT (effdate, prodcode, unitprice, is_deleted, stamp), INSERT (effdate, prodcode, unitprice, is_deleted, stamp), UPDATE (effdate, prodcode, unitprice, is_deleted, stamp), REFERENCES (effdate, prodcode, unitprice, is_deleted, stamp) ON TABLE public.pricehist FROM authenticated';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public.pricehist FROM service_role';
        EXECUTE 'REVOKE SELECT (effdate, prodcode, unitprice, is_deleted, stamp), INSERT (effdate, prodcode, unitprice, is_deleted, stamp), UPDATE (effdate, prodcode, unitprice, is_deleted, stamp), REFERENCES (effdate, prodcode, unitprice, is_deleted, stamp) ON TABLE public.pricehist FROM service_role';
        EXECUTE 'GRANT SELECT (prodcode, effdate, unitprice, is_deleted, stamp) ON TABLE public.pricehist TO service_role';
        EXECUTE 'GRANT INSERT (effdate, prodcode, unitprice) ON TABLE public.pricehist TO service_role';
        EXECUTE 'GRANT UPDATE (effdate, unitprice, is_deleted) ON TABLE public.pricehist TO service_role';
        EXECUTE 'GRANT SELECT ON TABLE public.product_current_prices TO service_role';
        EXECUTE 'GRANT SELECT (prodcode, is_deleted) ON TABLE public.product TO service_role';
        EXECUTE 'GRANT INSERT ON TABLE public.audit_log TO service_role';
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.mutate_pricehist_with_actor(TEXT, TEXT, DATE, DATE, NUMERIC, TEXT) TO service_role';
    END IF;
END;
$permissions$;

NOTIFY pgrst, 'reload schema';

COMMIT;
