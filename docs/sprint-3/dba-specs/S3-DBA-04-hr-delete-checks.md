# S3-DBA-04: HR child-reference and delete checks

## Purpose and scope

This reference describes the employee, department, and job history delete
contract, including the distinction between physical deletion and changing a
record's status. It documents expected behavior and does not apply schema
changes.

## Migration-runner warning

The Task 4 source documents a known incompatibility: the HOPE migration
directory contains legacy Department migration `010`, whose preflight rejects
the standalone status-based HOPE schema. The migration runner discovers every
SQL file in that directory, so the full HOPE migration command cannot currently
apply that stream to the standalone schema.

Do not run the full HOPE migration stream against that schema until migration
`010` is separated or explicitly excluded through an approved change. Task 4
was previously validated on an isolated PostgreSQL database by applying the
compatible migrations through `009`, then `012`; that does not validate the
blocked full-stream runner. Confirm the current migration state and approval
before any database operation.

## Referential integrity

The following validated foreign keys use `ON DELETE RESTRICT`:

| Parent key | Referencing column | Constraint |
|---|---|---|
| `employee.empno` | `jobhistory.empno` | `jobhistory_employee_fk` |
| `employee.empno` | `sales.empno` | `sales_employee_fk` |
| `employee.empno` | `app_user.employee_empno` | `app_user_employee_fk` |
| `department.deptcode` | `jobhistory.deptcode` | `jobhistory_department_fk` |
| `job.jobcode` | `jobhistory.jobcode` | `jobhistory_job_fk` |

Physical deletion of a referenced parent is rejected. Referenced key changes
are also rejected; child records are not silently reparented. A physical delete
of an unreferenced employee remains possible, but normal HR workflows should
prefer status changes.

## Status changes and history

| Record | Status-change behavior |
|---|---|
| Employee | Changing `Active` to `Inactive` is blocked while any linked sale is `Active`. Active job history and a linked app-user do not block it. |
| Department | May be deactivated while history refers to it; history is retained and still points to the inactive department. |
| Job | May be deactivated while history refers to it; history is retained and still points to the inactive job. |
| Employee with inactive sales | May be deactivated; inactive sales remain linked. |

Employee separation date (`sepdate`) is separate from the record's status.
Status changes do not rewrite the separation date, remove child rows, or
reactivate data.

The employee guard runs on an employee status update and rejects the
`Active`-to-`Inactive` transition when active sales exist. It raises SQLSTATE
`PZ001` with the `EMPLOYEE_DELETE_BLOCKED_ACTIVE_SALES` message prefix.
Preflight also rejects an inconsistent starting state where an inactive
employee has active sales.

## Child-count helpers

The read-only helpers are restricted to callers whose actor role is `Admin` or
`Superadmin`. An unknown parent raises `PZ003`; an unauthorized caller receives
`42501`.

```sql
SELECT * FROM public.count_employee_children('E-001');
-- active_job_history, active_sales, delete_blocked

SELECT * FROM public.count_department_children('D-001');
-- active_job_history, delete_blocked (false; history is retained)

SELECT * FROM public.count_job_children('J-001');
-- active_job_history, delete_blocked (false; history is retained)
```

Employee helper results are informational and can become stale; the database
trigger is authoritative at update time. Department and job history counts
are informational because soft-deactivation preserves those references.
Application code must separately authorize HR status transitions.

## Error handling and verification

| SQLSTATE | Meaning | Expected handling |
|---|---|---|
| `PZ001` | Active sales block employee deactivation. | Deactivate the active sales through an authorized workflow first; retain job history. |
| `PZ003` | Requested employee, department, or job does not exist. | Refresh the selected record. |
| `42501` | Caller cannot use a count helper. | Reject access and keep the helper unavailable to unauthorized callers. |
| `23001` | Physical delete is restricted by dependent rows. | Keep the parent and use the supported status workflow. |
| `23503` | Referenced key update violates referential integrity. | Keep referenced keys stable; do not reparent history implicitly. |
| `0A000` | `TRUNCATE` omits a referencing table. | Do not truncate HR tables; use supported row-level workflows. |

The rollback-only verification reference is
`tests/s3-dba-04-hr-delete-checks.sql`. It checks the foreign-key definitions,
active/inactive child counts, employee deactivation guard, history and account
preservation, helper authorization, key-update and physical-delete behavior,
and deletion of an unreferenced employee. Use an approved isolated development
database, and do not treat this test as validation of the incompatible full
migration stream described above.
