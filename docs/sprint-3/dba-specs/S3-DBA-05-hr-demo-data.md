# S3-DBA-05: HR demo-data reference

## Purpose and prerequisites

The HR fixture provides representative employee, department, job, job-history,
and linked-account records for development and verification. It is not
production data and should only be loaded into an approved development
database.

The seed expects active `Admin` and `User` roles and the required active HR
rights to exist first. It fails its preflight if those prerequisites are
missing. It does not create login passwords; the two sample accounts retain a
NULL password hash and require password setup.

## Fixture inventory

| Entity | Demo identifiers | Count | Scenarios |
|---|---|---:|---|
| Departments | `D-101` through `D-104` | 4 | People & Culture, Sales, Operations, Finance |
| Jobs | `J-101` through `J-107` | 7 | HR, sales, operations, and payroll roles |
| Employees | `E-101` through `E-107` | 7 | Active, separated, and inactive examples |
| Job history | Employee IDs above | 13 | Promotions, salary progression, transfer, and historical edge cases |

The records illustrate:

- `E-101`: department transfer and increasing salary in a continuing role.
- `E-102`: three job levels with increasing salary.
- `E-104`: inactive, separated on `2025-01-31`, with history ending no later
  than the separation date.
- `E-105`: employee with no history rows.
- `E-106`: inactive employee whose job-history row remains active.
- `E-107`: employee with only inactive history.

The sample login accounts are `hr.admin@example.test` (linked to `E-103`) and
`hr.analyst@example.test` (linked to `E-102`). They receive 16 HR permissions
in total: 13 for the demo Admin and 3 for the demo analyst. The analyst can
view and add job history but is not granted `JOBHISTORY_DELETE`.

## Repeat behavior

The seed handles existing fixture keys intentionally:

- Department, job, employee, and job-history conflicts use `DO NOTHING`; an
  existing row is not overwritten by a rerun.
- Demo accounts are upserted by case-insensitive email. Their names, role,
  and employee link are refreshed to the fixture values.
- Permission conflicts are set to `Active` if inactive; existing active
  permissions are left as-is.

This is repeat-safe fixture behavior, not a general-purpose reconciliation
mechanism. Review existing demo records before changing or removing them.

## Verification reference

`tests/s3-dba-05-hr-demo-seed.sql` is a rollback-only verification reference.
It checks the fixture counts, unique effective dates, employee history
scenarios, linked active accounts without passwords, all 16 permissions, and
the analyst/Admin effective-rights differences.

Run the verification only against an approved development database with the
required schema and roles already present. Do not load demo records into a
shared or production database.
