# S3-DBA-06: HR indexes and backup/restore reference

## Purpose and scope

This reference describes the HR query indexes and the safety contract for
standalone HOPE database backup and restore. It is documentation only; it does
not add or apply a migration, run a backup, or restore a database.

## Query indexes

| Index | Key order | Intended query path |
|---|---|---|
| `employee_status_name_lookup_idx` | `(status, lastname, firstname, empno)` | Filter by status and list employees in stable name order. |
| `department_status_name_lookup_idx` | `(status, deptname, deptcode)` | Filter by status and order departments by name. |
| `job_status_description_lookup_idx` | `(status, jobdesc, jobcode)` | Filter by status and order jobs by description. |
| `jobhistory_empno_effdate_idx` | `(empno, effdate DESC)` | Read an employee's history newest-first and support employee-key lookups. |
| `sales_empno_status_salesdate_idx` | `(empno, status, salesdate DESC)` | Find an employee's sales by status, newest-first, and support employee-key lookups. |

The three lookup indexes replace their former single-column status indexes.
The job-history and sales composites replace the former employee-key indexes.
Other HR migration indexes, including job-history job/department lookup
indexes, remain in place.

The query-plan test is
`tests/s3-dba-06-hr-query-indexes.sql`. It uses synthetic records and refreshes
planner statistics, so run it only against a disposable, approved test
database. The PostgreSQL planner chooses plans based on table size and
statistics; an index definition does not guarantee that every query will use
it.

## Migration sequencing caution

The index migration is intended to follow the compatible prerequisite HOPE
migrations. The Task 4 reference records that legacy migration `010` currently
prevents the full HOPE migration runner from applying to the standalone
status-based schema. Do not run the full stream merely to apply these indexes
until that incompatibility and the migration order are resolved through the
approved process.

## Backup safety

The documented backup command is development-only. It requires a development
environment and an allowed local database host, and it identifies a standalone
HOPE database from its migration history rather than accepting the separate
application database.

```text
npm run db:hope:backup
npm run db:hope:backup -- --output db/backups/hope-before-change.dump
```

The backup is a PostgreSQL custom-format archive. The default name includes a
UTC timestamp; an existing output is never overwritten. The archive is
validated with `pg_restore --list` before it is published. Backups can contain
sensitive data: keep them private and secure, and never commit or share them.

## Restore safety

Restore creates a new database; it does not overwrite the source:

```text
npm run db:hope:restore -- --input db/backups/hope-before-change.dump --target-db infoman_hope_restore
```

The operation requires the separate reset/admin credentials needed to create
the target database. The archive does not include cluster-wide PostgreSQL
roles, so required roles must already exist. The target must be a valid,
non-protected database name that is neither the configured source nor an
existing database.

Before restoring, the archive is checked with `pg_restore --list`. The restore
runs in a single transaction, then verifies HOPE migration history and core
tables. If restoration fails, the newly created target is removed where
possible; the source database is not modified. After a restore, point the
development configuration at the new database and run the approved status
and verification checks.

Use only a disposable/approved development target, never a shared or
production database. Keep credentials in the ignored local `.env`; do not
include secrets in commands, documentation, or commits.
