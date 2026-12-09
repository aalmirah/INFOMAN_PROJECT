-- Rollback-only integration test for migration 009.
BEGIN;

INSERT INTO public.job (jobcode, jobdesc) VALUES
  ('Q901', 'QA First Job'),
  ('Q902', 'QA Second Job');

INSERT INTO public.department (deptcode, deptname) VALUES
  ('Q901', 'QA First Dept'),
  ('Q902', 'QA Second Dept');

INSERT INTO public.employee
  (empno, lastname, firstname, hiredate, sepdate, status)
VALUES
  ('Q-901', 'NoHistory', 'Active', CURRENT_DATE - 400, NULL, 'Active'),
  ('Q-902', 'MultiHistory', 'Active', CURRENT_DATE - 400, NULL, 'Active'),
  ('Q-903', 'Separated', 'Active', CURRENT_DATE - 400, CURRENT_DATE - 10, 'Active'),
  ('Q-904', 'SoftDeleted', 'Active', CURRENT_DATE - 400, NULL, 'Inactive'),
  ('Q-905', 'FutureOnly', 'Active', CURRENT_DATE - 400, NULL, 'Active');

INSERT INTO public.jobhistory
  (empno, jobcode, effdate, salary, deptcode, status)
VALUES
  ('Q-902', 'Q901', CURRENT_DATE - 100, 40000, 'Q901', 'Active'),
  ('Q-902', 'Q901', CURRENT_DATE - 30, 50000, 'Q901', 'Active'),
  ('Q-902', 'Q902', CURRENT_DATE - 30, 55000, 'Q902', 'Inactive'),
  ('Q-902', 'Q902', CURRENT_DATE - 1, 60000, 'Q902', 'Inactive'),
  ('Q-902', 'Q902', CURRENT_DATE + 20, 65000, 'Q902', 'Active'),
  ('Q-903', 'Q901', CURRENT_DATE - 120, 40000, 'Q901', 'Active'),
  ('Q-903', 'Q902', CURRENT_DATE - 5, 55000, 'Q902', 'Active'),
  ('Q-904', 'Q901', CURRENT_DATE - 10, 40000, 'Q901', 'Active'),
  ('Q-905', 'Q901', CURRENT_DATE + 1, 40000, 'Q901', 'Active');

INSERT INTO public.app_user (first_name, last_name, email, role_id)
SELECT 'S3 DBA01', 'Verifier', 's3-dba-01-' || lower(r.name) || '@example.test', r.role_id
FROM public.role AS r
WHERE r.name IN ('Admin', 'Superadmin', 'User')
  AND r.status = 'Active';

DO $test$
DECLARE
  v_actual integer;
  v_distinct integer;
  v_assignment record;
  v_actor_id bigint;
BEGIN
  PERFORM set_config('app.actor_user_id', '', true);
  SELECT count(*)::integer INTO v_actual
  FROM public.employee_current_assignment_admin
  WHERE empno LIKE 'Q-9%';
  IF v_actual <> 0 THEN
    RAISE EXCEPTION 'No actor must see no Admin employee rows; got %', v_actual;
  END IF;

  SELECT count(*)::integer INTO v_actual
  FROM public.employee_current_assignment_active
  WHERE empno LIKE 'Q-9%';
  IF v_actual <> 0 THEN
    RAISE EXCEPTION 'No actor must see no active employee rows; got %', v_actual;
  END IF;

  SELECT user_id INTO v_actor_id
  FROM public.app_user
  WHERE email = 's3-dba-01-admin@example.test';
  PERFORM set_config('app.actor_user_id', v_actor_id::text, true);

  SELECT count(*)::integer, count(DISTINCT empno)::integer
    INTO v_actual, v_distinct
  FROM public.employee_current_assignment_admin
  WHERE empno LIKE 'Q-9%';
  IF v_actual <> 5 OR v_distinct <> 5 THEN
    RAISE EXCEPTION 'Admin view must return one row for each of five fixtures; got % rows, % employees',
      v_actual, v_distinct;
  END IF;

  SELECT count(*)::integer INTO v_actual
  FROM public.employee_current_assignment_admin
  WHERE empno IN ('E-001', 'E-002', 'E-003', 'E-004');
  IF v_actual <> 4 THEN
    RAISE EXCEPTION 'Admin view must retain all four provided employee fixtures; got %', v_actual;
  END IF;

  SELECT count(*)::integer INTO v_actual
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'employee_current_assignment_admin'
    AND column_name IN (
      'employee_status', 'employee_stamp', 'job_status',
      'department_status', 'jobhistory_status', 'jobhistory_stamp'
    );
  IF v_actual <> 6 THEN
    RAISE EXCEPTION 'Admin view must expose six administrative metadata columns; got %', v_actual;
  END IF;

  SELECT * INTO v_assignment
  FROM public.employee_current_assignment_admin
  WHERE empno = 'E-001';
  IF NOT FOUND
     OR v_assignment.jobcode IS DISTINCT FROM 'J-001'
     OR v_assignment.deptcode IS DISTINCT FROM 'D-001'
     OR v_assignment.salary IS DISTINCT FROM 52000::numeric THEN
    RAISE EXCEPTION 'Provided E-001 sample assignment was not resolved correctly';
  END IF;

  SELECT * INTO v_assignment
  FROM public.employee_current_assignment_admin
  WHERE empno = 'Q-901';
  IF NOT FOUND OR v_assignment.jobcode IS NOT NULL
     OR v_assignment.deptcode IS NOT NULL OR v_assignment.salary IS NOT NULL THEN
    RAISE EXCEPTION 'Employee without history must remain with NULL assignment fields';
  END IF;

  SELECT * INTO v_assignment
  FROM public.employee_current_assignment_admin
  WHERE empno = 'Q-902';
  IF v_assignment.jobcode IS DISTINCT FROM 'Q901'
     OR v_assignment.deptcode IS DISTINCT FROM 'Q901'
     OR v_assignment.salary IS DISTINCT FROM 50000::numeric
     OR v_assignment.effdate IS DISTINCT FROM CURRENT_DATE - 30 THEN
    RAISE EXCEPTION 'Latest active Q-902 assignment/tie-break failed: %', row_to_json(v_assignment);
  END IF;

  SELECT * INTO v_assignment
  FROM public.employee_current_assignment_admin
  WHERE empno = 'Q-903';
  IF v_assignment.jobcode IS DISTINCT FROM 'Q901'
     OR v_assignment.assignment_as_of_date IS DISTINCT FROM CURRENT_DATE - 10 THEN
    RAISE EXCEPTION 'Separated employee must resolve assignment as of sepdate: %', row_to_json(v_assignment);
  END IF;

  SELECT * INTO v_assignment
  FROM public.employee_current_assignment_admin
  WHERE empno = 'Q-904';
  IF v_assignment.employee_status IS DISTINCT FROM 'Inactive'
     OR v_assignment.jobcode IS DISTINCT FROM 'Q901' THEN
    RAISE EXCEPTION 'Admin view must retain inactive employee and assignment';
  END IF;

  SELECT * INTO v_assignment
  FROM public.employee_current_assignment_admin
  WHERE empno = 'Q-905';
  IF v_assignment.jobcode IS NOT NULL THEN
    RAISE EXCEPTION 'Future-only job history must not be current';
  END IF;

  SELECT count(*)::integer INTO v_actual
  FROM public.employee_current_assignment_active
  WHERE empno LIKE 'Q-9%';
  IF v_actual <> 3 THEN
    RAISE EXCEPTION 'Active view must exclude separated and inactive employees; got %', v_actual;
  END IF;

  SELECT count(*)::integer INTO v_actual
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'employee_current_assignment_active'
    AND column_name IN (
      'employee_status', 'employee_stamp', 'job_status',
      'department_status', 'jobhistory_status', 'jobhistory_stamp'
    );
  IF v_actual <> 0 THEN
    RAISE EXCEPTION 'Active view exposes % administrative metadata columns', v_actual;
  END IF;

  SELECT user_id INTO v_actor_id
  FROM public.app_user
  WHERE email = 's3-dba-01-user@example.test';
  PERFORM set_config('app.actor_user_id', v_actor_id::text, true);

  SELECT count(*)::integer INTO v_actual
  FROM public.employee_current_assignment_admin
  WHERE empno LIKE 'Q-9%';
  IF v_actual <> 0 THEN
    RAISE EXCEPTION 'User must not see the Admin view';
  END IF;

  SELECT count(*)::integer INTO v_actual
  FROM public.employee_current_assignment_active
  WHERE empno LIKE 'Q-9%';
  IF v_actual <> 3 THEN
    RAISE EXCEPTION 'User must see only active, non-separated employees; got %', v_actual;
  END IF;

  SELECT user_id INTO v_actor_id
  FROM public.app_user
  WHERE email = 's3-dba-01-superadmin@example.test';
  PERFORM set_config('app.actor_user_id', v_actor_id::text, true);

  SELECT count(*)::integer INTO v_actual
  FROM public.employee_current_assignment_admin
  WHERE empno LIKE 'Q-9%';
  IF v_actual <> 5 THEN
    RAISE EXCEPTION 'Superadmin must see all employee rows; got %', v_actual;
  END IF;
END;
$test$;

ROLLBACK;
