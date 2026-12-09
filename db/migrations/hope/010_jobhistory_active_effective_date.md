# S3-DBA-02: Job-history effective-date validation

Migration `010_jobhistory_active_effective_date.sql` enforces one active
job-history row per employee and effective date. It runs in its own
transaction through `npm run db:hope:migrate`; do not edit an applied
migration.

## Active versus inactive history

The partial unique index `jobhistory_active_empno_effdate_uq` covers
`(empno, effdate)` only where `status = 'Active'`.

- An employee can have multiple active history rows on different effective
  dates.
- Two different employees can have active assignments on the same date.
- An inactive (soft-deleted) history row does not block an active replacement
  with the same employee and effective date.
- Re-activating an inactive row is rejected if another active row already
  occupies that employee/date.

Existing data must satisfy this rule before the index is created. Check for
conflicts before applying the migration:

```sql
SELECT empno, effdate, count(*) AS active_rows,
       array_agg(jobcode ORDER BY jobcode) AS job_codes
FROM public.jobhistory
WHERE status = 'Active'
GROUP BY empno, effdate
HAVING count(*) > 1;
```

The migration fails atomically if conflicting active rows already exist; do
not resolve them by deleting history. Confirm the intended row with the
project owner and mark the superseded record `Inactive` through the approved
job-history workflow.

## Error handling

PostgreSQL rejects a conflicting insert or status change with SQLSTATE
`23505` and constraint/index name
`jobhistory_active_empno_effdate_uq`. The server should map that exact
SQLSTATE/name pair to a conflict response and a message such as:

> An active job-history entry already exists for this employee and effective date.

Do not treat every `23505` as this validation error: the table primary key and
other unique constraints can report the same SQLSTATE. Keep the database
constraint authoritative even when the form performs an earlier check.

## Apply and verify

Run against the separate HOPE development database:

```text
npm run db:hope:migrate
npm run db:hope:verify
```

After migration 010 is applied, run
`tests/s3-dba-02-jobhistory-effective-date.sql` with `psql`. The
rollback-only test verifies distinct effective dates and employees are
accepted, inactive history does not block a replacement, duplicate active
inserts and conflicting restores fail with the expected constraint name, and
soft-deactivation frees the date for a replacement.
