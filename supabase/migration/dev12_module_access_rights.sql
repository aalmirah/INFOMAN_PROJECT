
-- Add independent module-access rights and preserve action-to-module access.
BEGIN;

SET TRANSACTION ISOLATION LEVEL READ COMMITTED;

LOCK TABLE public.module, public.rights IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.user_permission IN SHARE ROW EXCLUSIVE MODE;

DO $catalogue$
DECLARE
  v_module record;
  v_access_code text;
  v_sort_order integer;
BEGIN
  IF (
    SELECT pg_catalog.count(*)
    FROM public.module
    WHERE code IN ('CUSTOMER', 'PRODUCT', 'HR', 'SALES', 'REPORTS')
      AND status = 'Active'
  ) <> 5 THEN
    RAISE EXCEPTION 'All five active DEV07 modules are required';
  END IF;

  FOR v_module IN
    SELECT module_id, code
    FROM public.module
    WHERE code IN ('CUSTOMER', 'PRODUCT', 'HR', 'SALES', 'REPORTS')
      AND status = 'Active'
    ORDER BY sort_order
  LOOP
    IF v_module.code = 'CUSTOMER' AND EXISTS (
      SELECT 1
      FROM public.rights
      WHERE module_id = v_module.module_id
        AND code = 'customers.view'
        AND action = 'VIEW'
        AND status = 'Active'
    ) THEN
      CONTINUE;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.rights
      WHERE module_id = v_module.module_id
        AND action = 'ACCESS'
        AND code IN (
          v_module.code || '_ACCESS',
          CASE
            WHEN v_module.code = 'PRODUCT' THEN 'products.access'
            ELSE pg_catalog.lower(v_module.code) || '.access'
          END
        )
        AND status = 'Active'
    ) THEN
      CONTINUE;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.rights
      WHERE code = v_module.code || '_ACCESS'
         OR code = CASE
           WHEN v_module.code = 'PRODUCT' THEN 'products.access'
           ELSE pg_catalog.lower(v_module.code) || '.access'
         END
    ) THEN
      RAISE EXCEPTION 'A module-access code exists with unexpected module or action';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.rights
      WHERE module_id = v_module.module_id
        AND pg_catalog.strpos(code, '.') > 0
    ) THEN
      v_access_code := CASE
        WHEN v_module.code = 'PRODUCT' THEN 'products.access'
        ELSE pg_catalog.lower(v_module.code) || '.access'
      END;
    ELSE
      v_access_code := v_module.code || '_ACCESS';
    END IF;

    SELECT COALESCE(pg_catalog.max(sort_order), 0) + 1
      INTO v_sort_order
      FROM public.rights
      WHERE module_id = v_module.module_id;

    INSERT INTO public.rights (code, module_id, action, label, sort_order, status)
    VALUES (v_access_code, v_module.module_id, 'ACCESS', 'Module Access', v_sort_order, 'Active');
  END LOOP;

  IF EXISTS (
    SELECT expected.code
    FROM (VALUES
      ('CUSTOMER', 'CUSTOMER_ACCESS', 'customers.access', 'customers.view'),
      ('PRODUCT', 'PRODUCT_ACCESS', 'products.access', NULL),
      ('HR', 'HR_ACCESS', 'hr.access', NULL),
      ('SALES', 'SALES_ACCESS', 'sales.access', NULL),
      ('REPORTS', 'REPORTS_ACCESS', 'reports.access', NULL)
    ) AS expected(code, legacy_access, dotted_access, customer_view)
    JOIN public.module AS module ON module.code = expected.code
    LEFT JOIN public.rights AS right_row
      ON right_row.module_id = module.module_id
     AND right_row.status = 'Active'
     AND (
       (
         right_row.action = 'ACCESS'
         AND right_row.code IN (expected.legacy_access, expected.dotted_access)
       )
       OR (
         expected.code = 'CUSTOMER'
         AND right_row.code = expected.customer_view
         AND right_row.action = 'VIEW'
       )
     )
    GROUP BY expected.code
    HAVING pg_catalog.count(right_row.right_id) <> 1
  ) THEN
    RAISE EXCEPTION 'Each DEV07 module must have exactly one active Module Access right';
  END IF;
END;
$catalogue$;

DO $function_update$
DECLARE
  v_function_oid regprocedure;
  v_function_definition text;
  v_updated_definition text;

  v_old_catalogue_guard constant text := $old_catalogue$
  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('CUSTOMER', 3), ('PRODUCT', 6), ('HR', 13), ('SALES', 7), ('REPORTS', 7)
    ) AS expected(code, right_count)
    LEFT JOIN public.module AS m ON m.code = expected.code AND m.status = 'Active'
    LEFT JOIN public.rights AS r ON r.module_id = m.module_id AND r.status = 'Active'
    GROUP BY expected.code, expected.right_count
    HAVING pg_catalog.count(DISTINCT m.module_id) <> 1
      OR pg_catalog.count(r.right_id) <> expected.right_count
  ) THEN
    RAISE EXCEPTION 'Rights catalogue changed; reload before saving';
  END IF;
$old_catalogue$;

  v_new_catalogue_guard constant text := $new_catalogue$
  IF EXISTS (
    WITH valid_module_access_codes(module_code, right_code, right_action) AS (
      VALUES
        ('CUSTOMER', 'CUSTOMER_ACCESS', 'ACCESS'),
        ('CUSTOMER', 'customers.access', 'ACCESS'),
        ('CUSTOMER', 'customers.view', 'VIEW'),
        ('PRODUCT', 'PRODUCT_ACCESS', 'ACCESS'),
        ('PRODUCT', 'products.access', 'ACCESS'),
        ('HR', 'HR_ACCESS', 'ACCESS'),
        ('HR', 'hr.access', 'ACCESS'),
        ('SALES', 'SALES_ACCESS', 'ACCESS'),
        ('SALES', 'sales.access', 'ACCESS'),
        ('REPORTS', 'REPORTS_ACCESS', 'ACCESS'),
        ('REPORTS', 'reports.access', 'ACCESS')
    )
    SELECT 1
    FROM (VALUES
      ('CUSTOMER', 2, 3),
      ('PRODUCT', 6, 6),
      ('HR', 13, 13),
      ('SALES', 7, 7),
      ('REPORTS', 7, 7)
    ) AS expected(code, minimum_action_count, maximum_action_count)
    LEFT JOIN public.module AS m
      ON m.code = expected.code
     AND m.status = 'Active'
    LEFT JOIN public.rights AS r
      ON r.module_id = m.module_id
     AND r.status = 'Active'
    GROUP BY expected.code,
             expected.minimum_action_count,
             expected.maximum_action_count
    HAVING pg_catalog.count(DISTINCT m.module_id) <> 1
      OR pg_catalog.count(r.right_id) FILTER (
        WHERE EXISTS (
          SELECT 1
          FROM valid_module_access_codes AS valid
          WHERE valid.module_code = m.code
            AND valid.right_code = r.code
            AND valid.right_action = r.action
        )
      ) <> 1
      OR pg_catalog.count(r.right_id) FILTER (
        WHERE r.right_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1
            FROM valid_module_access_codes AS valid
            WHERE valid.module_code = m.code
              AND valid.right_code = r.code
              AND valid.right_action = r.action
          )
      ) NOT BETWEEN expected.minimum_action_count
                AND expected.maximum_action_count
  ) THEN
    RAISE EXCEPTION 'Rights catalogue changed; reload before saving';
  END IF;
$new_catalogue$;

  v_old_selection_check constant text := $old_selection$
  IF NOT v_selected <@ v_catalogue OR NOT v_expected <@ v_catalogue THEN
    RAISE EXCEPTION 'Rights list includes an unavailable right';
  END IF;
$old_selection$;

  v_new_selection_check constant text := $new_selection$
  IF NOT v_selected <@ v_catalogue OR NOT v_expected <@ v_catalogue THEN
    RAISE EXCEPTION 'Rights list includes an unavailable right';
  END IF;

  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT permission_id ORDER BY permission_id),
    ARRAY[]::bigint[]
  )
  INTO v_selected
  FROM (
    SELECT selected.right_id AS permission_id
    FROM pg_catalog.unnest(v_selected) AS selected(right_id)

    UNION

    SELECT module_access.right_id AS permission_id
    FROM pg_catalog.unnest(v_selected) AS selected(right_id)
    JOIN public.rights AS action_right ON action_right.right_id = selected.right_id
    JOIN public.module AS module ON module.module_id = action_right.module_id
    JOIN public.rights AS module_access
      ON module_access.module_id = module.module_id
     AND module_access.status = 'Active'
     AND (
       module_access.action = 'ACCESS'
       OR (
         module.code = 'CUSTOMER'
         AND module_access.code = 'customers.view'
         AND module_access.action = 'VIEW'
       )
     )
    WHERE action_right.status = 'Active'
      AND module.status = 'Active'
      AND NOT (
        action_right.action = 'ACCESS'
        OR (
          module.code = 'CUSTOMER'
          AND action_right.code = 'customers.view'
          AND action_right.action = 'VIEW'
        )
      )
  ) AS selected_with_module_access;
$new_selection$;

  v_owner text;
BEGIN
  v_function_oid := pg_catalog.to_regprocedure(
    'public.dev07_save_user_permissions(uuid, uuid, bigint[], bigint[], bigint[])'
  );

  IF v_function_oid IS NULL THEN
    RAISE EXCEPTION 'Expected DEV07 rights-saving function is unavailable';
  END IF;

  SELECT pg_catalog.pg_get_userbyid(procedure.proowner)
    INTO v_owner
    FROM pg_catalog.pg_proc AS procedure
    WHERE procedure.oid = v_function_oid;

  IF v_owner IS DISTINCT FROM 'postgres'
     OR NOT pg_catalog.has_function_privilege('service_role', v_function_oid, 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', v_function_oid, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', v_function_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'DEV07 rights-saving function ownership or grants changed';
  END IF;

  v_function_definition := pg_catalog.pg_get_functiondef(v_function_oid);

  IF pg_catalog.strpos(v_function_definition, 'SECURITY DEFINER') = 0
     OR pg_catalog.strpos(v_function_definition, 'SET search_path') = 0
     OR pg_catalog.strpos(v_function_definition, 'SET row_security') = 0
     OR pg_catalog.strpos(
       v_function_definition,
       'auth.role() IS DISTINCT FROM ''service_role'''
     ) = 0
     OR pg_catalog.strpos(v_function_definition, 'p_actor_auth_id = p_target_auth_id') = 0
     OR pg_catalog.strpos(v_function_definition, 'p_expected') = 0 THEN
    RAISE EXCEPTION 'DEV07 rights-saving function does not match the secured definition';
  END IF;

  IF (
    (
      pg_catalog.length(v_function_definition) -
      pg_catalog.length(pg_catalog.replace(v_function_definition, v_old_catalogue_guard, ''))
    ) / pg_catalog.length(v_old_catalogue_guard)
  ) <> 1
     OR (
       (
         pg_catalog.length(v_function_definition) -
         pg_catalog.length(pg_catalog.replace(v_function_definition, v_old_selection_check, ''))
       ) / pg_catalog.length(v_old_selection_check)
     ) <> 1 THEN
    RAISE EXCEPTION 'DEV07 rights-saving function does not match the expected catalogue checks';
  END IF;

  v_updated_definition := pg_catalog.replace(
    pg_catalog.replace(
      v_function_definition,
      v_old_catalogue_guard,
      v_new_catalogue_guard
    ),
    v_old_selection_check,
    v_new_selection_check
  );

  -- Validate the replacement without falsely matching the old selection
  -- check, which is intentionally the opening portion of the new block.
  IF pg_catalog.strpos(v_updated_definition, v_old_catalogue_guard) <> 0
     OR (
       (
         pg_catalog.length(v_updated_definition) -
         pg_catalog.length(
           pg_catalog.replace(v_updated_definition, v_new_catalogue_guard, '')
         )
       ) / pg_catalog.length(v_new_catalogue_guard)
     ) <> 1
     OR (
       (
         pg_catalog.length(v_updated_definition) -
         pg_catalog.length(
           pg_catalog.replace(v_updated_definition, v_new_selection_check, '')
         )
       ) / pg_catalog.length(v_new_selection_check)
     ) <> 1 THEN
    RAISE EXCEPTION 'Could not safely update DEV07 module-access enforcement';
  END IF;

  EXECUTE v_updated_definition;
END;
$function_update$;

COMMIT;
