BEGIN;

LOCK TABLE public.module, public.rights IN SHARE ROW EXCLUSIVE MODE;

DO $module_access$
DECLARE
  v_module record;
  v_access_code text;
  v_access_count integer;
  v_sort_order integer;
BEGIN
  IF (
    SELECT count(*)
    FROM public.module
    WHERE code IN ('CUSTOMER', 'PRODUCT', 'HR', 'SALES', 'REPORTS')
      AND status = 'Active'
  ) <> 5 THEN
    RAISE EXCEPTION 'All five active DEV07 modules are required';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.rights AS right_row
    LEFT JOIN public.module AS module ON module.module_id = right_row.module_id
    JOIN (VALUES
      ('CUSTOMER_ACCESS', 'CUSTOMER', 'ACCESS'),
      ('customers.access', 'CUSTOMER', 'ACCESS'),
      ('customers.view', 'CUSTOMER', 'VIEW'),
      ('PRODUCT_ACCESS', 'PRODUCT', 'ACCESS'),
      ('products.access', 'PRODUCT', 'ACCESS'),
      ('HR_ACCESS', 'HR', 'ACCESS'),
      ('hr.access', 'HR', 'ACCESS'),
      ('SALES_ACCESS', 'SALES', 'ACCESS'),
      ('sales.access', 'SALES', 'ACCESS'),
      ('REPORTS_ACCESS', 'REPORTS', 'ACCESS'),
      ('reports.access', 'REPORTS', 'ACCESS')
    ) AS expected(code, module_code, action) ON expected.code = right_row.code
    WHERE module.code IS DISTINCT FROM expected.module_code
       OR right_row.action IS DISTINCT FROM expected.action
  ) THEN
    RAISE EXCEPTION 'A module-access right code is already assigned incorrectly';
  END IF;

  FOR v_module IN
    SELECT module_id, code
    FROM public.module
    WHERE code IN ('CUSTOMER', 'PRODUCT', 'HR', 'SALES', 'REPORTS')
      AND status = 'Active'
    ORDER BY sort_order
  LOOP
    SELECT count(*)
      INTO v_access_count
      FROM public.rights AS right_row
      WHERE right_row.module_id = v_module.module_id
        AND right_row.status = 'Active'
        AND (
          (
            right_row.action = 'ACCESS'
            AND right_row.code IN (
              v_module.code || '_ACCESS',
              CASE
                WHEN v_module.code = 'PRODUCT' THEN 'products.access'
                ELSE pg_catalog.lower(v_module.code) || '.access'
              END
            )
          )
          OR (
            v_module.code = 'CUSTOMER'
            AND right_row.code = 'customers.view'
            AND right_row.action = 'VIEW'
          )
        );

    IF v_access_count > 1 THEN
      RAISE EXCEPTION 'A module has multiple active Module Access rights';
    ELSIF v_access_count = 1 THEN
      CONTINUE;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.rights AS right_row
      WHERE right_row.code IN (
        v_module.code || '_ACCESS',
        CASE
          WHEN v_module.code = 'PRODUCT' THEN 'products.access'
          ELSE pg_catalog.lower(v_module.code) || '.access'
        END,
        CASE WHEN v_module.code = 'CUSTOMER' THEN 'customers.view' END
      )
    ) THEN
      RAISE EXCEPTION 'A module-access code exists but is not active';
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

    SELECT COALESCE(max(sort_order), 0) + 1
      INTO v_sort_order
      FROM public.rights
      WHERE module_id = v_module.module_id;

    INSERT INTO public.rights (code, module_id, action, label, sort_order, status)
    VALUES (v_access_code, v_module.module_id, 'ACCESS', 'Module Access', v_sort_order, 'Active');
  END LOOP;

  IF EXISTS (
    SELECT module.code
    FROM public.module AS module
    LEFT JOIN public.rights AS right_row
      ON right_row.module_id = module.module_id
     AND right_row.status = 'Active'
     AND (
       (
         right_row.action = 'ACCESS'
         AND right_row.code IN (
           module.code || '_ACCESS',
           CASE
             WHEN module.code = 'PRODUCT' THEN 'products.access'
             ELSE pg_catalog.lower(module.code) || '.access'
           END
         )
       )
       OR (
         module.code = 'CUSTOMER'
         AND right_row.code = 'customers.view'
         AND right_row.action = 'VIEW'
       )
     )
    WHERE module.code IN ('CUSTOMER', 'PRODUCT', 'HR', 'SALES', 'REPORTS')
      AND module.status = 'Active'
    GROUP BY module.code
    HAVING count(right_row.right_id) <> 1
  ) THEN
    RAISE EXCEPTION 'Each DEV07 module must have exactly one active Module Access right';
  END IF;
END;
$module_access$;

COMMIT;
