-- Rollback-only integration test for migration 012.
BEGIN;

INSERT INTO public.employee
  (empno, lastname, firstname, hiredate, sepdate, status)
VALUES
  ('E-901', 'Delete', 'Check', DATE '2024-01-01', DATE '2025-12-31', 'Active'),
  ('E-902', 'NoChild', 'Check', DATE '2024-01-01', NULL, 'Active');

INSERT INTO public.department (deptcode, deptname)
VALUES
  ('D-901', 'Delete Check'),
  ('D-902', 'No Child Check');

INSERT INTO public.job (jobcode, jobdesc)
VALUES
  ('J-901', 'Delete Check'),
  ('J-902', 'No Child Check');

INSERT INTO public.jobhistory
  (empno, jobcode, effdate, salary, deptcode, status)
VALUES
  ('E-901', 'J-901', DATE '2025-01-01', 50000, 'D-901', 'Active');

INSERT INTO public.sales (transno, salesdate, custno, empno, status)
VALUES ('T-901', DATE '2025-01-02', 'C-001', 'E-901', 'Active');

INSERT INTO public.app_user
  (first_name, last_name, email, role_id, employee_empno)
VALUES
  ('S3 DBA04', 'Admin', 's3dba04-admin@example.test',
   (SELECT role_id FROM public.role WHERE name = 'Admin'), NULL),
  ('S3 DBA04', 'Linked', 's3dba04-linked@example.test',
   (SELECT role_id FROM public.role WHERE name = 'User'), 'E-901');

DO $test$
DECLARE
  v_actual integer;
  v_admin_id bigint;
  v_user_id bigint;
  v_active_job_history bigint;
  v_active_sales bigint;
  v_delete_blocked boolean;
  v_sqlstate text;
  v_message text;
  v_fk record;
BEGIN
  FOR v_fk IN
    SELECT *
    FROM (VALUES
      ('jobhistory', 'jobhistory_employee_fk', 'employee', 'empno', 'empno'),
      ('jobhistory', 'jobhistory_job_fk', 'job', 'jobcode', 'jobcode'),
      ('jobhistory', 'jobhistory_department_fk', 'department', 'deptcode', 'deptcode'),
      ('sales', 'sales_employee_fk', 'employee', 'empno', 'empno'),
      ('app_user', 'app_user_employee_fk', 'employee', 'employee_empno', 'empno')
    ) AS expected(
      child_table,
      constraint_name,
      parent_table,
      child_column,
      parent_column
    )
  LOOP
    SELECT count(*)::integer INTO v_actual
    FROM pg_catalog.pg_constraint AS c
    WHERE c.contype = 'f'
      AND c.conname = v_fk.constraint_name
      AND c.conrelid = to_regclass(format('public.%I', v_fk.child_table))
      AND c.confrelid = to_regclass(format('public.%I', v_fk.parent_table))
      AND c.confdeltype = 'r'
      AND c.convalidated
      AND c.conkey = ARRAY[(
        SELECT a.attnum
        FROM pg_catalog.pg_attribute AS a
        WHERE a.attrelid = c.conrelid
          AND a.attname = v_fk.child_column
          AND NOT a.attisdropped
      )]
      AND c.confkey = ARRAY[(
        SELECT a.attnum
        FROM pg_catalog.pg_attribute AS a
        WHERE a.attrelid = c.confrelid
          AND a.attname = v_fk.parent_column
          AND NOT a.attisdropped
      )];

    IF v_actual <> 1 THEN
      RAISE EXCEPTION 'Missing or invalid ON DELETE RESTRICT foreign key: %',
        v_fk.constraint_name;
    END IF;
  END LOOP;

  SELECT user_id INTO v_admin_id
  FROM public.app_user
  WHERE email = 's3dba04-admin@example.test';
  PERFORM set_config('app.actor_user_id', v_admin_id::text, true);

  SELECT active_job_history, active_sales, delete_blocked
    INTO v_active_job_history, v_active_sales, v_delete_blocked
    FROM public.count_employee_children('E-901');
  IF v_active_job_history <> 1 OR v_active_sales <> 1 OR NOT v_delete_blocked THEN
    RAISE EXCEPTION 'Employee child counts should block deletion; got history=%, sales=%, blocked=%',
      v_active_job_history, v_active_sales, v_delete_blocked;
  END IF;

  SELECT active_job_history, delete_blocked
    INTO v_active_job_history, v_delete_blocked
    FROM public.count_department_children('D-901');
  IF v_active_job_history <> 1 OR v_delete_blocked THEN
    RAISE EXCEPTION 'Department history should be retained, not block soft deletion; got history=%, blocked=%',
      v_active_job_history, v_delete_blocked;
  END IF;

  SELECT active_job_history, delete_blocked
    INTO v_active_job_history, v_delete_blocked
    FROM public.count_job_children('J-901');
  IF v_active_job_history <> 1 OR v_delete_blocked THEN
    RAISE EXCEPTION 'Job history should be retained, not block soft deletion; got history=%, blocked=%',
      v_active_job_history, v_delete_blocked;
  END IF;

  BEGIN
    UPDATE public.employee SET status = 'Inactive' WHERE empno = 'E-901';
    RAISE EXCEPTION 'Expected employee soft delete to be blocked';
  EXCEPTION WHEN SQLSTATE 'PZ001' THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    IF v_sqlstate <> 'PZ001'
       OR v_message NOT LIKE 'EMPLOYEE_DELETE_BLOCKED_ACTIVE_SALES:%active_sales=1; active_job_history=1 is retained.%' THEN
      RAISE EXCEPTION 'Unexpected employee block: % %', v_sqlstate, v_message;
    END IF;
  END;

  UPDATE public.department SET status = 'Inactive' WHERE deptcode = 'D-901';
  UPDATE public.job SET status = 'Inactive' WHERE jobcode = 'J-901';

  SELECT active_job_history, active_sales, delete_blocked
    INTO v_active_job_history, v_active_sales, v_delete_blocked
    FROM public.count_employee_children('E-901');
  IF v_active_job_history <> 1 OR v_active_sales <> 1 OR NOT v_delete_blocked THEN
    RAISE EXCEPTION 'Employee deletion should be blocked by sales while preserving active history';
  END IF;

  SELECT active_job_history, delete_blocked
    INTO v_active_job_history, v_delete_blocked
    FROM public.count_department_children('D-901');
  IF v_active_job_history <> 1 OR v_delete_blocked THEN
    RAISE EXCEPTION 'Inactive department should retain, but not block on, active history';
  END IF;

  SELECT active_job_history, delete_blocked
    INTO v_active_job_history, v_delete_blocked
    FROM public.count_job_children('J-901');
  IF v_active_job_history <> 1 OR v_delete_blocked THEN
    RAISE EXCEPTION 'Inactive job should retain, but not block on, active history';
  END IF;

  SELECT count(*)::integer INTO v_actual
  FROM public.jobhistory AS jh
  JOIN public.job AS j ON j.jobcode = jh.jobcode
  JOIN public.department AS d ON d.deptcode = jh.deptcode
  WHERE jh.empno = 'E-901'
    AND jh.status = 'Active'
    AND j.status = 'Inactive'
    AND d.status = 'Inactive';
  IF v_actual <> 1 THEN
    RAISE EXCEPTION 'Soft-deleting job/department must preserve active historical links';
  END IF;

  UPDATE public.sales SET status = 'Inactive' WHERE transno = 'T-901';
  UPDATE public.employee SET status = 'Inactive' WHERE empno = 'E-901';

  SELECT count(*)::integer INTO v_actual
  FROM public.app_user AS u
  JOIN public.employee AS e ON e.empno = u.employee_empno
  WHERE u.email = 's3dba04-linked@example.test'
    AND u.status = 'Active'
    AND e.empno = 'E-901'
    AND e.status = 'Inactive'
    AND EXISTS (
      SELECT 1
      FROM public.jobhistory AS jh
      WHERE jh.empno = e.empno
        AND jh.jobcode = 'J-901'
        AND jh.status = 'Active'
    )
    AND e.sepdate = DATE '2025-12-31';
  IF v_actual <> 1 THEN
    RAISE EXCEPTION 'Employee soft delete must preserve linked login, active history, and separation date';
  END IF;

  UPDATE public.employee SET status = 'Active' WHERE empno = 'E-901';

  SELECT count(*)::integer INTO v_actual
  FROM public.employee AS e
  JOIN public.jobhistory AS jh ON jh.empno = e.empno
  WHERE e.empno = 'E-901'
    AND e.status = 'Active'
    AND e.sepdate = DATE '2025-12-31'
    AND jh.jobcode = 'J-901'
    AND jh.status = 'Active';
  IF v_actual <> 1 THEN
    RAISE EXCEPTION 'Restoring an employee must preserve the separate separation date and job history';
  END IF;

  SELECT user_id INTO v_user_id
  FROM public.app_user
  WHERE email = 's3dba04-linked@example.test';
  PERFORM set_config('app.actor_user_id', v_user_id::text, true);

  BEGIN
    PERFORM public.count_employee_children('E-901');
    RAISE EXCEPTION 'Expected non-admin delete-count access to be rejected';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  PERFORM set_config('app.actor_user_id', v_admin_id::text, true);

  BEGIN
    PERFORM public.count_job_children('J-999');
    RAISE EXCEPTION 'Expected unknown job to be rejected';
  EXCEPTION WHEN SQLSTATE 'PZ003' THEN
    NULL;
  END;

  BEGIN
    UPDATE public.employee SET empno = 'E-911' WHERE empno = 'E-901';
    RAISE EXCEPTION 'Expected employee key update to be blocked by foreign keys'
      USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
    NULL;
  END;

  BEGIN
    UPDATE public.department SET deptcode = 'D-911' WHERE deptcode = 'D-901';
    RAISE EXCEPTION 'Expected department key update to be blocked by foreign keys'
      USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
    NULL;
  END;

  BEGIN
    UPDATE public.job SET jobcode = 'J-911' WHERE jobcode = 'J-901';
    RAISE EXCEPTION 'Expected job key update to be blocked by foreign keys'
      USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
    NULL;
  END;

  BEGIN
    DELETE FROM public.employee WHERE empno = 'E-901';
    RAISE EXCEPTION 'Expected employee deletion to be blocked by its references'
      USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN restrict_violation THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_message = CONSTRAINT_NAME;
    IF v_sqlstate <> '23001'
       OR v_message NOT IN (
         'jobhistory_employee_fk',
         'sales_employee_fk',
         'app_user_employee_fk'
       ) THEN
      RAISE EXCEPTION 'Unexpected employee delete blocker: % %', v_sqlstate, v_message;
    END IF;
  END;

  BEGIN
    DELETE FROM public.department WHERE deptcode = 'D-901';
    RAISE EXCEPTION 'Expected department deletion to be blocked by history'
      USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN restrict_violation THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_message = CONSTRAINT_NAME;
    IF v_sqlstate <> '23001' OR v_message <> 'jobhistory_department_fk' THEN
      RAISE EXCEPTION 'Unexpected department delete blocker: % %', v_sqlstate, v_message;
    END IF;
  END;

  BEGIN
    DELETE FROM public.job WHERE jobcode = 'J-901';
    RAISE EXCEPTION 'Expected job deletion to be blocked by history'
      USING ERRCODE = 'ZZ001';
  EXCEPTION WHEN restrict_violation THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_message = CONSTRAINT_NAME;
    IF v_sqlstate <> '23001' OR v_message <> 'jobhistory_job_fk' THEN
      RAISE EXCEPTION 'Unexpected job delete blocker: % %', v_sqlstate, v_message;
    END IF;
  END;

  DELETE FROM public.employee WHERE empno = 'E-902';
  GET DIAGNOSTICS v_actual = ROW_COUNT;
  IF v_actual <> 1 THEN
    RAISE EXCEPTION 'Unreferenced employee deletion should remain possible; deleted % rows', v_actual;
  END IF;
END;
$test$;

ROLLBACK;
