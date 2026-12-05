DO $preflight$
DECLARE
  v_missing_constraints text;
  v_inconsistent_parents text;
BEGIN
  IF to_regclass('public.employee') IS NULL
     OR to_regclass('public.department') IS NULL
     OR to_regclass('public.job') IS NULL
     OR to_regclass('public.jobhistory') IS NULL
     OR to_regclass('public.sales') IS NULL
     OR to_regclass('public.app_user') IS NULL
     OR to_regprocedure('public.app_actor_role()') IS NULL THEN
    RAISE EXCEPTION
      'S3-DBA-04 requires the HOPE HR tables, app_user, and app_actor_role()';
  END IF;

  SELECT string_agg(required.constraint_name, ', ')
    INTO v_missing_constraints
    FROM (VALUES
      ('jobhistory_employee_fk', 'jobhistory', 'employee', 'empno', 'empno'),
      ('jobhistory_job_fk', 'jobhistory', 'job', 'jobcode', 'jobcode'),
      ('jobhistory_department_fk', 'jobhistory', 'department', 'deptcode', 'deptcode'),
      ('sales_employee_fk', 'sales', 'employee', 'empno', 'empno'),
      ('app_user_employee_fk', 'app_user', 'employee', 'employee_empno', 'empno')
    ) AS required(
      constraint_name,
      child_table,
      parent_table,
      child_column,
      parent_column
    )
   WHERE NOT EXISTS (
     SELECT 1
       FROM pg_catalog.pg_constraint AS c
      WHERE c.contype = 'f'
        AND c.conname = required.constraint_name
        AND c.conrelid = to_regclass(format('public.%I', required.child_table))
        AND c.confrelid = to_regclass(format('public.%I', required.parent_table))
        AND c.confdeltype = 'r'
        AND c.convalidated
        AND c.conkey = ARRAY[(
          SELECT a.attnum
          FROM pg_catalog.pg_attribute AS a
          WHERE a.attrelid = c.conrelid
            AND a.attname = required.child_column
            AND NOT a.attisdropped
        )]
        AND c.confkey = ARRAY[(
          SELECT a.attnum
          FROM pg_catalog.pg_attribute AS a
          WHERE a.attrelid = c.confrelid
            AND a.attname = required.parent_column
            AND NOT a.attisdropped
        )]
   );

  IF v_missing_constraints IS NOT NULL THEN
    RAISE EXCEPTION
      'S3-DBA-04 requires validated ON DELETE RESTRICT foreign keys: %',
      v_missing_constraints;
  END IF;

  SELECT string_agg(inconsistent.empno, ', ' ORDER BY inconsistent.empno)
    INTO v_inconsistent_parents
    FROM (
      SELECT DISTINCT e.empno::text AS empno
        FROM public.employee AS e
        JOIN public.sales AS s ON s.empno = e.empno
       WHERE e.status = 'Inactive'
         AND s.status = 'Active'
       ORDER BY empno
       LIMIT 10
    ) AS inconsistent;

  IF v_inconsistent_parents IS NOT NULL THEN
    RAISE EXCEPTION
      'S3-DBA-04 found active sales for inactive employees: %. Deactivate the sales or restore the employees before retrying.',
      v_inconsistent_parents;
  END IF;
END;
$preflight$;

CREATE FUNCTION public.guard_employee_active_sales_delete() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_active_job_history bigint := 0;
  v_active_sales bigint := 0;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status <> 'Active' OR NEW.status <> 'Inactive' THEN
    RETURN NEW;
  END IF;

  SELECT count(*) INTO v_active_job_history
    FROM public.jobhistory
   WHERE empno = OLD.empno
     AND status = 'Active';

  SELECT count(*) INTO v_active_sales
    FROM public.sales
   WHERE empno = OLD.empno
     AND status = 'Active';

  IF v_active_sales > 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = 'PZ001',
      MESSAGE = format(
        'EMPLOYEE_DELETE_BLOCKED_ACTIVE_SALES: Employee %s has active_sales=%s; active_job_history=%s is retained.',
        OLD.empno,
        v_active_sales,
        v_active_job_history
      ),
      DETAIL = format(
        'Active job-history rows: %s; active sales: %s.',
        v_active_job_history,
        v_active_sales
      );
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_employee_active_sales_delete() IS
  'Blocks employee soft deletion while active sales reference the employee; active job history is preserved.';

CREATE TRIGGER employee_active_sales_delete_guard
BEFORE UPDATE OF status ON public.employee
FOR EACH ROW EXECUTE FUNCTION public.guard_employee_active_sales_delete();

COMMENT ON TRIGGER employee_active_sales_delete_guard ON public.employee IS
  'Requires active sales to be deactivated before employee soft deletion; retains linked job history and login accounts.';

CREATE FUNCTION public.count_employee_children(p_empno text)
RETURNS TABLE (
  active_job_history bigint,
  active_sales bigint,
  delete_blocked boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_role text := public.app_actor_role();
BEGIN
  IF v_actor_role IS DISTINCT FROM 'Admin'
     AND v_actor_role IS DISTINCT FROM 'Superadmin' THEN
    RAISE EXCEPTION 'Only Admin or Superadmin may inspect employee delete checks.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.employee WHERE empno = p_empno) THEN
    RAISE EXCEPTION 'Unknown employee number: %.', p_empno
      USING ERRCODE = 'PZ003';
  END IF;

  SELECT count(*) INTO active_job_history
    FROM public.jobhistory
   WHERE empno = p_empno
     AND status = 'Active';
  SELECT count(*) INTO active_sales
    FROM public.sales
   WHERE empno = p_empno
     AND status = 'Active';
  delete_blocked := active_sales > 0;
  RETURN NEXT;
END;
$$;

COMMENT ON FUNCTION public.count_employee_children(text) IS
  'Returns active job-history and sales counts; active sales block employee soft deletion.';

CREATE FUNCTION public.count_department_children(p_deptcode text)
RETURNS TABLE (active_job_history bigint, delete_blocked boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_role text := public.app_actor_role();
BEGIN
  IF v_actor_role IS DISTINCT FROM 'Admin'
     AND v_actor_role IS DISTINCT FROM 'Superadmin' THEN
    RAISE EXCEPTION 'Only Admin or Superadmin may inspect department delete checks.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.department WHERE deptcode = p_deptcode) THEN
    RAISE EXCEPTION 'Unknown department code: %.', p_deptcode
      USING ERRCODE = 'PZ003';
  END IF;

  SELECT count(*) INTO active_job_history
    FROM public.jobhistory
   WHERE deptcode = p_deptcode
     AND status = 'Active';
  delete_blocked := false;
  RETURN NEXT;
END;
$$;

COMMENT ON FUNCTION public.count_department_children(text) IS
  'Returns active job-history rows retained when a department is soft-deleted.';

CREATE FUNCTION public.count_job_children(p_jobcode text)
RETURNS TABLE (active_job_history bigint, delete_blocked boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_role text := public.app_actor_role();
BEGIN
  IF v_actor_role IS DISTINCT FROM 'Admin'
     AND v_actor_role IS DISTINCT FROM 'Superadmin' THEN
    RAISE EXCEPTION 'Only Admin or Superadmin may inspect job delete checks.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.job WHERE jobcode = p_jobcode) THEN
    RAISE EXCEPTION 'Unknown job code: %.', p_jobcode
      USING ERRCODE = 'PZ003';
  END IF;

  SELECT count(*) INTO active_job_history
    FROM public.jobhistory
   WHERE jobcode = p_jobcode
     AND status = 'Active';
  delete_blocked := false;
  RETURN NEXT;
END;
$$;

COMMENT ON FUNCTION public.count_job_children(text) IS
  'Returns active job-history rows retained when a job is soft-deleted.';

GRANT EXECUTE ON FUNCTION public.count_employee_children(text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.count_department_children(text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.count_job_children(text) TO PUBLIC;
