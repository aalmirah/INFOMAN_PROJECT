BEGIN;

DO $test$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM pg_indexes
  WHERE schemaname = 'public'
    AND indexname = ANY (ARRAY[
      'employee_status_name_lookup_idx',
      'department_status_name_lookup_idx',
      'job_status_description_lookup_idx',
      'jobhistory_empno_effdate_idx',
      'sales_empno_status_salesdate_idx'
    ]);
  IF v_count <> 5 THEN
    RAISE EXCEPTION 'Expected all 5 HR query indexes, found %.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM pg_indexes
  WHERE schemaname = 'public'
    AND indexname = ANY (ARRAY[
      'employee_status_idx',
      'department_status_idx',
      'job_status_idx',
      'jobhistory_empno_idx',
      'sales_empno_idx'
    ]);
  IF v_count <> 0 THEN
      RAISE EXCEPTION 'Expected 5 replaced single-column indexes to be absent, found %.', v_count;
  END IF;

  IF EXISTS (SELECT 1 FROM employee WHERE empno LIKE 'T____') THEN
    RAISE EXCEPTION 'Synthetic employee key range T0001-T9000 is already in use.';
  END IF;
  IF EXISTS (SELECT 1 FROM department WHERE deptcode ~ '^D[0-9]{4}$')
    OR EXISTS (SELECT 1 FROM job WHERE jobcode ~ '^J[0-9]{4}$') THEN
    RAISE EXCEPTION 'Synthetic department/job key ranges D0001-D9000 or J0001-J9000 are already in use.';
  END IF;
END;
$test$;

INSERT INTO department (deptcode, deptname, status)
SELECT
  'D' || lpad(n::text, 4, '0'),
  'Dept' || lpad(n::text, 4, '0'),
  CASE WHEN n % 10 = 0 THEN 'Active' ELSE 'Inactive' END
FROM generate_series(1, 9000) AS department_numbers(n);

INSERT INTO job (jobcode, jobdesc, status)
SELECT
  'J' || lpad(n::text, 4, '0'),
  'Job' || lpad(n::text, 4, '0'),
  CASE WHEN n % 10 = 0 THEN 'Active' ELSE 'Inactive' END
FROM generate_series(1, 9000) AS job_numbers(n);

INSERT INTO employee (empno, lastname, firstname, gender, hiredate, status)
SELECT
  'T' || lpad(n::text, 4, '0'),
  'Surname' || lpad(n::text, 4, '0'),
  'LoadTest',
  'F',
  DATE '2020-01-01',
  CASE WHEN n % 10 = 0 THEN 'Active' ELSE 'Inactive' END
FROM generate_series(1, 9000) AS employee_numbers(n);

INSERT INTO jobhistory (empno, jobcode, effdate, salary, deptcode, status)
SELECT
  'T' || lpad(employee_number::text, 4, '0'),
  'J-001',
  DATE '2020-01-01' + day_number,
  50000.00 + day_number,
  'D-001',
  CASE WHEN day_number % 2 = 0 THEN 'Active' ELSE 'Inactive' END
FROM generate_series(1, 100) AS employee_numbers(employee_number)
CROSS JOIN generate_series(1, 300) AS history_days(day_number);

INSERT INTO sales (transno, salesdate, custno, empno, status)
SELECT
  'S' || lpad(row_number() OVER (ORDER BY e.empno, sale_number)::text, 7, '0'),
  DATE '2025-01-01' + sale_number,
  'C-001',
  e.empno,
  CASE WHEN sale_number % 2 = 0 THEN 'Active' ELSE 'Inactive' END
FROM employee e
CROSS JOIN generate_series(1, 100) AS sales_per_employee(sale_number)
WHERE e.empno BETWEEN 'T0001' AND 'T9000'
  AND e.status = 'Active';

ANALYZE public.employee;
ANALYZE public.jobhistory;
ANALYZE public.sales;
ANALYZE public.department;
ANALYZE public.job;

EXPLAIN (ANALYZE, BUFFERS)
SELECT deptcode, deptname
FROM public.department
WHERE status = 'Active'
ORDER BY deptname, deptcode
LIMIT 50;

EXPLAIN (ANALYZE, BUFFERS)
SELECT jobcode, jobdesc
FROM public.job
WHERE status = 'Active'
ORDER BY jobdesc, jobcode
LIMIT 50;

EXPLAIN (ANALYZE, BUFFERS)
SELECT empno, firstname, lastname
FROM public.employee
WHERE status = 'Active'
ORDER BY lastname, firstname, empno
LIMIT 50;

EXPLAIN (ANALYZE, BUFFERS)
SELECT empno, jobcode, deptcode, effdate, salary, status
FROM public.jobhistory
WHERE empno = 'T0001'
ORDER BY effdate DESC
LIMIT 25;

EXPLAIN (ANALYZE, BUFFERS)
SELECT transno, salesdate
FROM public.sales
WHERE empno = 'T0010'
  AND status = 'Active'
ORDER BY salesdate DESC
LIMIT 10;

ROLLBACK;
