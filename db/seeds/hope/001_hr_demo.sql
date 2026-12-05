DO $preflight$
DECLARE
  missing_rights text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM role WHERE name = 'Admin' AND status = 'Active'
  ) OR NOT EXISTS (
    SELECT 1 FROM role WHERE name = 'User' AND status = 'Active'
  ) THEN
    RAISE EXCEPTION 'Run npm run db:hope:seed first; active Admin and User roles are required.';
  END IF;

  SELECT string_agg(required.code, ', ' ORDER BY required.code)
    INTO missing_rights
  FROM (VALUES
    ('JOB_ADD'), ('JOB_EDIT'), ('JOB_DELETE'),
    ('DEPARTMENT_ADD'), ('DEPARTMENT_EDIT'), ('DEPARTMENT_DELETE'),
    ('EMPLOYEE_ADD'), ('EMPLOYEE_EDIT'), ('EMPLOYEE_DELETE'),
    ('JOBHISTORY_VIEW'), ('JOBHISTORY_ADD'), ('JOBHISTORY_EDIT'), ('JOBHISTORY_DELETE')
  ) AS required(code)
  LEFT JOIN rights r ON r.code = required.code AND r.status = 'Active'
  WHERE r.right_id IS NULL;

  IF missing_rights IS NOT NULL THEN
    RAISE EXCEPTION 'Run npm run db:hope:seed first; required active HR rights are missing: %.', missing_rights;
  END IF;
END;
$preflight$;

INSERT INTO department (deptcode, deptname, status) VALUES
  ('D-101', 'People & Culture', 'Active'),
  ('D-102', 'Sales', 'Active'),
  ('D-103', 'Operations', 'Active'),
  ('D-104', 'Finance', 'Active')
ON CONFLICT (deptcode) DO NOTHING;

INSERT INTO job (jobcode, jobdesc, status) VALUES
  ('J-101', 'HR Assistant', 'Active'),
  ('J-102', 'HR Specialist', 'Active'),
  ('J-103', 'HR Manager', 'Active'),
  ('J-104', 'Sales Associate', 'Active'),
  ('J-105', 'Account Executive', 'Active'),
  ('J-106', 'Operations Coord', 'Active'),
  ('J-107', 'Payroll Analyst', 'Active')
ON CONFLICT (jobcode) DO NOTHING;

INSERT INTO employee
  (empno, lastname, firstname, gender, birthdate, hiredate, sepdate, status)
VALUES
  ('E-101', 'Chen', 'Alex', 'M', '1990-05-14', '2020-06-01', NULL, 'Active'),
  ('E-102', 'Patel', 'Maya', 'F', '1988-10-22', '2021-08-01', NULL, 'Active'),
  ('E-103', 'Lee', 'Jordan', 'F', '1986-03-09', '2020-04-01', NULL, 'Active'),
  ('E-104', 'Rivera', 'Sam', 'M', '1993-07-18', '2022-01-10', '2025-01-31', 'Inactive'),
  ('E-105', 'Santos', 'Nia', 'F', '1998-12-03', '2024-02-12', NULL, 'Active'),
  ('E-106', 'Garcia', 'Kai', 'M', '1989-08-27', '2019-03-18', NULL, 'Inactive'),
  ('E-107', 'Wilson', 'Leo', 'M', '1996-11-06', '2023-07-01', NULL, 'Active')
ON CONFLICT (empno) DO NOTHING;

INSERT INTO jobhistory (empno, jobcode, effdate, salary, deptcode, status) VALUES
  ('E-101', 'J-104', '2020-06-01', 42000.00, 'D-102', 'Active'),
  ('E-101', 'J-105', '2022-01-15', 56000.00, 'D-102', 'Active'),
  ('E-101', 'J-105', '2024-06-01', 62500.00, 'D-103', 'Active'),
  ('E-101', 'J-105', '2025-03-01', 67500.00, 'D-103', 'Active'),
  ('E-102', 'J-101', '2021-08-01', 40000.00, 'D-101', 'Active'),
  ('E-102', 'J-102', '2023-05-01', 52000.00, 'D-101', 'Active'),
  ('E-102', 'J-103', '2025-01-01', 72000.00, 'D-101', 'Active'),
  ('E-103', 'J-106', '2020-04-01', 50000.00, 'D-103', 'Active'),
  ('E-103', 'J-106', '2022-04-01', 58000.00, 'D-103', 'Active'),
  ('E-104', 'J-104', '2022-01-10', 40000.00, 'D-102', 'Active'),
  ('E-104', 'J-105', '2024-12-01', 47500.00, 'D-102', 'Active'),
  ('E-106', 'J-107', '2019-03-18', 51000.00, 'D-104', 'Active'),
  ('E-107', 'J-101', '2023-07-01', 38000.00, 'D-101', 'Inactive')
ON CONFLICT (empno, jobcode, effdate) DO NOTHING;

WITH demo_users(first_name, last_name, email, role_name, employee_empno) AS (
  VALUES
    ('Jordan', 'Lee', 'hr.admin@example.test', 'Admin', 'E-103'),
    ('Maya', 'Patel', 'hr.analyst@example.test', 'User', 'E-102')
)
INSERT INTO app_user (first_name, last_name, email, role_id, employee_empno)
SELECT d.first_name, d.last_name, d.email, r.role_id, d.employee_empno
FROM demo_users d
JOIN role r ON r.name = d.role_name AND r.status = 'Active'
ON CONFLICT (lower(email)) DO UPDATE
SET first_name = EXCLUDED.first_name,
    last_name = EXCLUDED.last_name,
    role_id = EXCLUDED.role_id,
    employee_empno = EXCLUDED.employee_empno;

SELECT set_config(
  'app.actor_user_id',
  (SELECT user_id::text FROM app_user WHERE email = 'hr.admin@example.test'),
  true
);

WITH demo_permissions(email, right_code) AS (
  VALUES
    ('hr.admin@example.test', 'JOB_ADD'),
    ('hr.admin@example.test', 'JOB_EDIT'),
    ('hr.admin@example.test', 'JOB_DELETE'),
    ('hr.admin@example.test', 'DEPARTMENT_ADD'),
    ('hr.admin@example.test', 'DEPARTMENT_EDIT'),
    ('hr.admin@example.test', 'DEPARTMENT_DELETE'),
    ('hr.admin@example.test', 'EMPLOYEE_ADD'),
    ('hr.admin@example.test', 'EMPLOYEE_EDIT'),
    ('hr.admin@example.test', 'EMPLOYEE_DELETE'),
    ('hr.admin@example.test', 'JOBHISTORY_VIEW'),
    ('hr.admin@example.test', 'JOBHISTORY_ADD'),
    ('hr.admin@example.test', 'JOBHISTORY_EDIT'),
    ('hr.admin@example.test', 'JOBHISTORY_DELETE'),
    ('hr.analyst@example.test', 'EMPLOYEE_EDIT'),
    ('hr.analyst@example.test', 'JOBHISTORY_VIEW'),
    ('hr.analyst@example.test', 'JOBHISTORY_ADD')
)
INSERT INTO user_permission (user_id, right_id, granted_by)
SELECT target.user_id, r.right_id, admin.user_id
FROM demo_permissions d
JOIN app_user target ON target.email = d.email
JOIN rights r ON r.code = d.right_code AND r.status = 'Active'
CROSS JOIN app_user admin
WHERE admin.email = 'hr.admin@example.test'
ON CONFLICT (user_id, right_id) DO UPDATE
SET status = 'Active'
WHERE user_permission.status <> 'Active';
