
-- Require an explicitly selected Module Access right for every selected action.
BEGIN;

SET TRANSACTION ISOLATION LEVEL READ COMMITTED;

SELECT pg_catalog.pg_advisory_xact_lock(174545, 7);

DO $function_update$
DECLARE
  v_function_oid regprocedure;
  v_function_definition text;
  v_updated_definition text;

  v_old_selection_check constant text := $old_selection$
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
$old_selection$;

  v_new_selection_check constant text := $new_selection$
  IF NOT v_selected <@ v_catalogue OR NOT v_expected <@ v_catalogue THEN
    RAISE EXCEPTION 'Rights list includes an unavailable right';
  END IF;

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
    FROM pg_catalog.unnest(v_selected) AS selected(right_id)
    JOIN public.rights AS action_right
      ON action_right.right_id = selected.right_id
    JOIN public.module AS module
      ON module.module_id = action_right.module_id
    WHERE action_right.status = 'Active'
      AND module.status = 'Active'
      AND NOT EXISTS (
        SELECT 1
        FROM valid_module_access_codes AS access_code
        WHERE access_code.module_code = module.code
          AND access_code.right_code = action_right.code
          AND access_code.right_action = action_right.action
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.rights AS module_access
        JOIN valid_module_access_codes AS access_code
          ON access_code.module_code = module.code
         AND access_code.right_code = module_access.code
         AND access_code.right_action = module_access.action
        WHERE module_access.module_id = module.module_id
          AND module_access.status = 'Active'
          AND module_access.right_id = ANY(v_selected)
      )
  ) THEN
    RAISE EXCEPTION 'Action permissions require Module Access';
  END IF;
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
     OR pg_catalog.strpos(
       v_function_definition,
       'v_target_profile.role IS DISTINCT FROM ''user'''
     ) = 0 THEN
    RAISE EXCEPTION 'DEV07 rights-saving function does not match the secured definition';
  END IF;

  IF (
    pg_catalog.length(v_function_definition) -
    pg_catalog.length(
      pg_catalog.replace(v_function_definition, v_old_selection_check, '')
    )
  ) / pg_catalog.length(v_old_selection_check) <> 1 THEN
    RAISE EXCEPTION 'DEV07 rights-saving function does not match the expected selection check';
  END IF;

  v_updated_definition := pg_catalog.replace(
    v_function_definition,
    v_old_selection_check,
    v_new_selection_check
  );

  -- The old selection check is intentionally the opening portion
  -- of the new block, so validate the complete replacement instead.
  IF (
    (
      pg_catalog.length(v_updated_definition) -
      pg_catalog.length(
        pg_catalog.replace(v_updated_definition, v_new_selection_check, '')
      )
    ) / pg_catalog.length(v_new_selection_check)
  ) <> 1
     OR pg_catalog.strpos(
       v_updated_definition,
       'selected_with_module_access'
     ) <> 0
     OR pg_catalog.strpos(
       v_updated_definition,
       'Action permissions require Module Access'
     ) = 0 THEN
    RAISE EXCEPTION 'Could not safely update DEV07 Module Access enforcement';
  END IF;

  EXECUTE v_updated_definition;
END;
$function_update$;

COMMIT;
