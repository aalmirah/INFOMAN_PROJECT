# S3-DBA-01: Employee current assignment

Migration `009_employee_current_assignment.sql` adds the current job and
department read surfaces for employee screens and reports. The normal HOPE
migration runner applies it transactionally. Do not edit an applied migration.

## Read surfaces

| View | Admin / Superadmin | User | Administrative columns |
|---|---|---|---|
| `employee_current_assignment_admin` | All employees, including inactive and separated employees | No rows | Includes employee/job/department/history status and employee/history stamps |
| `employee_current_assignment_active` | Active, non-separated employees | Active, non-separated employees | Omits status and stamp fields |

Both views return at most one row per employee and include employees with no
eligible job history. The `*_admin` view uses the existing transaction-local
`app.actor_user_id` context through `app_actor_role()`, as do the Sprint 2
module views. Set that context only in trusted server code; never accept an
actor ID from a browser or other client input.

## Assignment rules

- Select only `jobhistory` rows with `status = 'Active'` and `effdate` no
  later than the employee's assignment-as-of date.
- The assignment-as-of date is `CURRENT_DATE`, capped at an earlier
  `sepdate`. Separated employees therefore retain their final eligible
  assignment, while future-dated history never appears early.
- Prefer the greatest effective date. If legacy data has more than one
  active assignment on that date, use ascending `jobcode` then `deptcode` as
  a deterministic tie-breaker. S3-DBA-02 is expected to prevent duplicate
  effective dates for new data.
- Employees without eligible history remain in the view with NULL job,
  department, effective date, and salary columns.
- Inactive job and department lookup rows do not erase an employee's
  historical assignment. The Admin/Superadmin view includes their status;
  the active view omits administrative status metadata.
- A soft-deleted employee or an employee whose separation date is before
  `CURRENT_DATE` appears only in the Admin/Superadmin view.

The partial index on active job history supports the effective-date lookup.

## Query examples

Use the management view for authorized Admin/Superadmin screens and reports:

```sql
SELECT empno, firstname, lastname, employee_status, is_current_employee,
       jobcode, jobdesc, deptcode, deptname, effdate, salary
FROM public.employee_current_assignment_admin
ORDER BY lastname, firstname, empno;
```

Use the active view for employee lists that must not expose administrative
status or stamp fields:

```sql
SELECT empno, firstname, lastname, sepdate,
       jobcode, jobdesc, deptcode, deptname, effdate, salary
FROM public.employee_current_assignment_active
ORDER BY lastname, firstname, empno;
```

Run these queries on the same connection after setting the authenticated
actor's ID transaction-locally:

```sql
BEGIN;
SET LOCAL app.actor_user_id = '123'; -- trusted server-side ID
SELECT empno, jobcode, deptcode, effdate, salary
FROM public.employee_current_assignment_active
WHERE empno = 'E-001';
COMMIT;
```

## Apply and verify

From the repository root, against the separate HOPE development database:

```text
npm run db:hope:migrate
npm run db:hope:verify
```

For focused edge-case verification, run
`tests/s3-dba-01-employee-current-assignment.sql` with `psql` after migration
009 is applied. The script runs in a transaction and rolls back all fixtures.
It checks the provided `E-001` sample assignment, multiple effective dates,
same-date tie handling, inactive history, future assignments, missing
history, inactive employees, separated employees, one-row-per-employee
behavior, actor filtering, and metadata visibility.
