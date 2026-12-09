# S3-DBA-03: App-user to employee link

## Purpose and scope

This reference describes the optional association between an `app_user` login
account and an `employee` record. It documents the database contract; it does
not add or apply a migration.

The relationship uses `app_user.employee_empno` as a nullable foreign key to
`employee.empno`. The existing account model remains valid for users who are
not associated with an employee.

## Data integrity rules

| Case | Database behavior |
|---|---|
| `employee_empno` is `NULL` | Allowed; any number of unlinked accounts may exist. |
| Non-NULL `employee_empno` references no employee | Rejected by the foreign key (`23503`). |
| Two accounts reference the same employee | Rejected by the partial unique index (`23505`, `app_user_employee_empno_uq`). |
| A linked employee's `empno` is changed | Rejected by `app_user_employee_fk` (`23001`). |
| A linked employee is physically deleted | Rejected by `app_user_employee_fk` (`23001`). |
| A linked employee is soft-deactivated | Allowed; the account and association remain. |
| An account is reassigned to an unlinked employee | Allowed when the new employee exists and is not already linked. |

The partial unique index is defined on non-NULL links only:

```sql
CREATE UNIQUE INDEX app_user_employee_empno_uq
  ON public.app_user (employee_empno)
  WHERE employee_empno IS NOT NULL;
```

The foreign key uses `ON UPDATE RESTRICT` and `ON DELETE RESTRICT`. Changing
`employee.status` is not a physical delete and does not remove the association.
Employee separation (`sepdate`) is also independent of the login link.

## Existing-data preflight

Before any approved schema change, check for duplicate non-NULL links:

```sql
SELECT employee_empno, count(*) AS linked_accounts
FROM public.app_user
WHERE employee_empno IS NOT NULL
GROUP BY employee_empno
HAVING count(*) > 1;
```

Resolve any returned rows with the account owners before proceeding. Do not
automatically unlink accounts or delete employee data. A failed transactional
unique-index build should leave the existing schema unchanged.

## Application error handling

Treat a duplicate-link error as a conflict only when both SQLSTATE `23505` and
constraint/index name `app_user_employee_empno_uq` match. Do not classify all
unique violations as employee-link conflicts. Handle invalid employee
references (`23503`) and restricted employee key/deletion operations (`23001`)
as separate cases.

## Verification reference

The rollback-only database test is
`tests/s3-dba-03-app-user-employee-link.sql`. It covers a valid association,
multiple unlinked accounts, duplicate and invalid references, account
reassignment, restricted employee key changes and physical deletion, and
soft-deactivation of a linked employee. Run it only against an approved
development database after the compatible schema is present.
