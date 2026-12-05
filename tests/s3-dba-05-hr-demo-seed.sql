BEGIN;

DO $test$
DECLARE
  v_count integer;
  v_granted boolean;
BEGIN
  SELECT count(*) INTO v_count
  FROM department
  WHERE deptcode BETWEEN 'D-101' AND 'D-104';
  IF v_count <> 4 THEN
    RAISE EXCEPTION 'Expected 4 HR demo departments, got %.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM job
  WHERE jobcode BETWEEN 'J-101' AND 'J-107';
  IF v_count <> 7 THEN
    RAISE EXCEPTION 'Expected 7 HR demo jobs, got %.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM employee
  WHERE empno BETWEEN 'E-101' AND 'E-107';
  IF v_count <> 7 THEN
    RAISE EXCEPTION 'Expected 7 HR demo employees, got %.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM jobhistory
  WHERE empno BETWEEN 'E-101' AND 'E-107';
  IF v_count <> 13 THEN
    RAISE EXCEPTION 'Expected 13 HR demo history entries, got %.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM (
    SELECT empno, effdate
    FROM jobhistory
    WHERE empno BETWEEN 'E-101' AND 'E-107'
    GROUP BY empno, effdate
    HAVING count(*) > 1
  ) duplicate_effective_dates;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'HR demo history has duplicate effective dates for an employee.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM jobhistory
    WHERE empno = 'E-102'
    GROUP BY empno
    HAVING count(*) = 3
       AND count(DISTINCT jobcode) = 3
       AND min(salary) < max(salary)
  ) THEN
    RAISE EXCEPTION 'E-102 should demonstrate a three-step promotion and salary growth.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM jobhistory
    WHERE empno = 'E-101'
    GROUP BY empno
    HAVING count(DISTINCT deptcode) = 2
       AND count(*) FILTER (WHERE jobcode = 'J-105') = 3
       AND min(salary) FILTER (WHERE jobcode = 'J-105')
           < max(salary) FILTER (WHERE jobcode = 'J-105')
  ) THEN
    RAISE EXCEPTION 'E-101 should demonstrate a transfer and salary changes.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM employee e
    JOIN jobhistory h ON h.empno = e.empno
    WHERE e.empno = 'E-104'
      AND e.status = 'Inactive'
      AND e.sepdate = DATE '2025-01-31'
    GROUP BY e.empno, e.sepdate
    HAVING max(h.effdate) <= e.sepdate
  ) THEN
    RAISE EXCEPTION 'E-104 should be separated with a history ending before separation.';
  END IF;

  IF EXISTS (SELECT 1 FROM jobhistory WHERE empno = 'E-105') THEN
    RAISE EXCEPTION 'E-105 is the no-history edge case and must have no job-history rows.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM employee e
    JOIN jobhistory h ON h.empno = e.empno
    WHERE e.empno = 'E-106' AND e.status = 'Inactive' AND h.status = 'Active'
  ) THEN
    RAISE EXCEPTION 'E-106 should demonstrate an inactive employee with active history.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM jobhistory
    WHERE empno = 'E-107' AND status = 'Inactive'
  ) OR EXISTS (
    SELECT 1 FROM jobhistory
    WHERE empno = 'E-107' AND status = 'Active'
  ) THEN
    RAISE EXCEPTION 'E-107 should have only inactive history and no current assignment.';
  END IF;

  SELECT count(*) INTO v_count
  FROM app_user u
  JOIN employee e ON e.empno = u.employee_empno
  WHERE u.email IN ('hr.admin@example.test', 'hr.analyst@example.test')
    AND u.status = 'Active'
    AND NOT u.is_blocked
    AND u.password_hash IS NULL
    AND u.must_set_password;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'Expected two active, linked HR demo users without passwords, got %.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM user_permission up
  JOIN app_user u ON u.user_id = up.user_id
  WHERE u.email IN ('hr.admin@example.test', 'hr.analyst@example.test')
    AND up.status = 'Active';
  IF v_count <> 16 THEN
    RAISE EXCEPTION 'Expected 16 active HR demo permissions, got %.', v_count;
  END IF;

  SELECT granted INTO v_granted
  FROM v_user_effective_rights
  WHERE email = 'hr.analyst@example.test' AND right_code = 'JOBHISTORY_VIEW';
  IF v_granted IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'The HR analyst should have JOBHISTORY_VIEW.';
  END IF;

  SELECT granted INTO v_granted
  FROM v_user_effective_rights
  WHERE email = 'hr.analyst@example.test' AND right_code = 'JOBHISTORY_DELETE';
  IF v_granted IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'The HR analyst should not have JOBHISTORY_DELETE.';
  END IF;

  SELECT granted INTO v_granted
  FROM v_user_effective_rights
  WHERE email = 'hr.admin@example.test' AND right_code = 'JOBHISTORY_DELETE';
  IF v_granted IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'The HR admin should have JOBHISTORY_DELETE.';
  END IF;
END;
$test$;

ROLLBACK;
