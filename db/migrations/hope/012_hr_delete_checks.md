# S3-DBA-04: Employee, department, and job delete checks

Migration `012_hr_delete_checks.sql` verifies the existing HR foreign keys and
adds an employee soft-delete blocker for active sales.

The current HOPE migration directory also contains legacy Department migration
010, whose preflight intentionally rejects the standalone status-based HOPE
schema. Because the migration runner discovers every SQL file in this
directory, `npm run db:hope:migrate` cannot currently apply the full stream to
that schema. Do not run that command against a standalone HOPE database until
migration 010 is separated or explicitly excluded. Task 4 was validated on an
isolated PostgreSQL database by applying the compatible HOPE migrations
through 009, then 012; this does not verify the blocked full-stream runner.

## Relationships and delete rules

| Parent | Dependent rows | Rule |
|---|---|---|
| `employee.empno` | `jobhistory.empno`, `sales.empno`, optional `app_user.employee_empno` | Validated `ON DELETE RESTRICT` foreign keys |
| `department.deptcode` | `jobhistory.deptcode` | Validated `ON DELETE RESTRICT` foreign key |
| `job.jobcode` | `jobhistory.jobcode` | Validated `ON DELETE RESTRICT` foreign key |

Migration 012 checks that these named, validated foreign keys exist before it
installs the guards. The rollback-only test also checks their source and
target columns and delete actions against PostgreSQL's constraint catalog.
Referenced key changes remain blocked by the foreign keys.

## Soft delete, restore, and history behavior

- Soft-deleting an employee is blocked while any linked sale is Active.
  Active job history is historical data and does not block employee
  soft deletion. A linked `app_user` also does not block it; the login and
  history remain linked and unchanged.
- Soft-deleting a department or job is allowed even when job history refers
  to it. The history remains unchanged and continues to resolve to the
  inactive lookup row. This is intentional for historical reporting.
- Inactive sales remain linked and do not block employee soft deletion. No
  child rows are deleted or reactivated automatically.
- Employee separation (`sepdate`) is distinct from record status. Changing
  the soft-delete status does not change `sepdate`.
- The application must authorize all HR status transitions using the
  caller's HR permissions. The employee trigger adds a database-level active
  sales check but does not replace application authorization.
- Physical deletion of a referenced employee, department, or job is rejected
  by its foreign key. Deleting an unreferenced employee remains possible;
  this preserves the existing optional hard-delete behavior. `TRUNCATE`
  cannot remove a referenced parent without also truncating its child tables.
  Normal application workflows should use status changes.

Before applying the migration to an existing database, inspect and resolve
any Active sales rows whose employee is Inactive. The migration fails
transactionally with the employee codes if it finds any. Active job history
may reference inactive employee, job, or department rows; an app-user link to
an inactive employee is also allowed.

The read-only helpers return child counts for use before showing a
confirmation. `delete_blocked` from the employee helper indicates whether
active sales block soft deletion. Department/job history counts are
informational: soft deletion preserves those references.

```sql
SELECT * FROM public.count_employee_children('E-001');
-- active_job_history, active_sales, delete_blocked (active sales block)

SELECT * FROM public.count_department_children('D-001');
-- active_job_history, delete_blocked=false (soft delete preserves history)

SELECT * FROM public.count_job_children('J-001');
-- active_job_history, delete_blocked=false (soft delete preserves history)
```

The employee status-update trigger repeats the active-sales check and is
authoritative; helper results are informational and can become stale before
the update. The department and job counts are informational because their
status changes do not remove or deactivate historical references.

## Error handling

Map stable SQLSTATEs and message prefixes, not full interpolated messages.
Log the database error for diagnostics and return a user-friendly message.

| SQLSTATE | Prefix / condition | Expected handling |
|---|---|---|
| `PZ001` | `EMPLOYEE_DELETE_BLOCKED_ACTIVE_SALES` | Deactivate the employee's active sales first; preserve job history. |
| `PZ003` | Unknown employee, department, or job in a count helper | Refresh the selected record and retry. |
| `42501` | Non-Admin/Superadmin calls a count helper | Hide the helper from unauthorized callers and reject access. |
| `23001` | Physical `DELETE` of a parent with dependent rows (`RESTRICT`) | Keep the referenced parent; deactivate it instead. |
| `23503` | Parent key update with dependent rows (`NO ACTION`) | Keep referenced keys stable; do not reparent history implicitly. |
| `0A000` | `TRUNCATE` omits a referencing table | Do not truncate HR tables; use supported row-level workflows. |

## Verification

Apply the HOPE migrations to a development database, then run:

```text
psql -v ON_ERROR_STOP=1 -f tests/s3-dba-04-hr-delete-checks.sql
```

The rollback-only test covers foreign-key definitions, active and inactive
child counts, employee soft-delete blocking/allowance, allowed department/job
soft deletes, preserved history, employee separation-date and linked-account
preservation, helper authorization, key updates, referenced-parent deletes,
and deletion of an unreferenced employee.
