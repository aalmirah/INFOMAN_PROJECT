# S3-DBA-03: Link app users to employees

Migration `011_app_user_employee_link.sql` completes the optional
`app_user.employee_empno` relationship to `employee.empno`. Migration 003
already made the column nullable and added the foreign key; migration 011
enforces the documented one-to-one association, replaces the non-unique
lookup index, and makes the existing restrictive update/delete behavior
explicit. It runs transactionally through `npm run db:hope:migrate`.

## Referential behavior

- An account may have `employee_empno = NULL`; multiple unlinked login
  accounts remain valid.
- A non-NULL value must reference an existing `employee.empno`.
- An employee can be linked to at most one `app_user`; the partial unique
  index excludes NULL values.
- A linked employee's `empno` cannot be changed and a linked employee cannot
  be physically deleted. Both operations fail with SQLSTATE `23001` and
  constraint `app_user_employee_fk`.
- Soft deletion by setting `employee.status = 'Inactive'` is allowed and
  preserves the account and association. Employee separation is also
  independent of the login link.
- A user account can be reassigned to another unlinked employee by updating
  `app_user.employee_empno` to that employee's identifier.

The database rejects duplicate employee links with SQLSTATE `23505` and
index name `app_user_employee_empno_uq`. Map that exact SQLSTATE/name pair to
a conflict response; do not map every `23505` as an employee-link error.

Before applying migration 011 to a database with existing user rows, check
for duplicate links:

```sql
SELECT employee_empno, count(*) AS linked_accounts
FROM public.app_user
WHERE employee_empno IS NOT NULL
GROUP BY employee_empno
HAVING count(*) > 1;
```

Resolve any conflict with the account owners before migrating; do not
automatically unlink accounts or delete employee data. The migration is
transactional, so a failed unique-index build leaves the existing schema
unchanged.

## Verification

Apply the HOPE migrations to a development database, then run
`tests/s3-dba-03-app-user-employee-link.sql` with `psql`. This rollback-only
test covers valid links, multiple NULL links, duplicate and invalid
references, account reassignment, employee key updates/deletes, and soft
deletion of a linked employee.
