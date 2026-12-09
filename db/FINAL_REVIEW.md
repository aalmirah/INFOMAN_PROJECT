# Final database review runbook

This runbook covers the standalone HOPE migration stream. The repository's
application migration stream and legacy `database/schema.sql` are separate;
never apply both migration streams to one database. See [`SCHEMA.md`](SCHEMA.md)
for the table dictionary.

## Sign-off prerequisites and current evidence

Run the final review only after the integration branch contains all required
Sprint 4 work: S4-DBA-01 through S4-DBA-05, S4-DEV-07, and S4-DEV-08. The
corresponding GitHub work includes PRs #239–#243 and issues #212/#213. Confirm
that these changes are integrated before using the validation commands below;
the Task 3 and Task 4 branches are separate from the current Task 5 base.

At this PR's preparation, the end-to-end rebuild and backup/restore have not
been executed: there is no configured `.env`, PostgreSQL CLI, or supplied
test/staging database. Keep issue #219 open until the execution evidence is
recorded.

| Check | Evidence to record | Status |
|---|---|---|
| Clean HOPE rebuild from migrations | Command output; `db:hope:status` reports zero pending migrations | Not run |
| Repeat-safe seed execution | Two successful seed runs and unchanged verifier results | Not run |
| HOPE database verification | `db:hope:verify`, delete checks, and dependent report/audit verifier outputs | Not run |
| Backup archive | Test/staging source, archive path outside Git, SHA-256, and successful `pg_restore --list` | Not run |
| Restore verification | New restore database name, `pg_restore --exit-on-error` result, migration status, and verifier results | Not run |
| Schema dictionary and runbook | Reviewed `SCHEMA.md` and this document | Prepared in this PR |

Do not record an unexecuted command as a pass. Use only synthetic/test data;
never commit or share database dumps, credentials, or production data.

## Clean rebuild of the HOPE development database

Use only a disposable local development database. The reset command drops and
recreates the configured `DB_NAME`; it is not a staging or production reset.
Before proceeding, check `.env` has `DB_ENV=development`, `DB_HOST=localhost`,
the intended `DB_NAME=infoman_hope`, and the intended local database owner.
Configure `DB_RESET_USER` and `DB_RESET_PASSWORD` only if a separate reset
account is needed; setting `DB_RESET_USER` requires `DB_RESET_PASSWORD`. Keep
`DB_RESET_ALLOWED_HOSTS` empty for localhost-only resets. Add a remote host
only when it is an explicitly approved development database.

From the repository root in PowerShell:

```powershell
npm.cmd ci
npm.cmd run db:reset
```

Type the exact database name when prompted. Then apply and verify the HOPE
stream:

```powershell
npm.cmd run db:hope:migrate
npm.cmd run db:hope:status
npm.cmd run db:hope:seed
npm.cmd run db:hope:seed
npm.cmd run db:hope:verify
npm.cmd run db:hope:verify:delete-checks
```

After PRs #241 and #242 are integrated, run their database verifiers too:

```powershell
node db/scripts/verify-reports.js
node db/scripts/verify-audit-queries.js
```

Acceptance evidence is a successful migration run, `0 pending` in migration
status, both seed runs completing, and all verifier assertions passing. The
seed runner executes each SQL seed in its own transaction. The current seed
upserts the default roles, modules, and rights, reactivating those catalog
entries and updating their labels/order to the declared defaults; repeat it
only in the disposable development database used for this rebuild.

The application stream in `db/migrations/` is additive and depends on its
separately provisioned application baseline. It is not a clean standalone
replacement for the HOPE base migrations. If it is part of the release review,
validate it against its own development database and record the baseline used.
Do not use the legacy destructive `database/schema.sql` as a migration or
apply it to the HOPE database.

## Backup and restore test

Perform this test on a dedicated test/staging PostgreSQL environment with
synthetic data and an approved backup location. Do not use production
credentials or restore over an existing database. Use matching PostgreSQL
client/server major versions where possible. The commands below prompt for
passwords; do not put passwords in command arguments or committed files.

Set these PowerShell variables to the approved test/staging values and choose
a unique backup filename and a new restore database name:

```powershell
$DbHost = 'replace-with-test-host'
$DbPort = 5432
$DbUser = 'replace-with-test-role'
$SourceDatabase = 'infoman_hope'
$RestoreDatabase = 'infoman_hope_restore_test'
$BackupFile = Join-Path $env:TEMP 'hope-review-unique-name.dump'

if (Test-Path $BackupFile) {
  throw "Refusing to overwrite existing backup: $BackupFile"
}
```

Create and inspect a custom-format logical backup:

```powershell
pg_dump --host $DbHost --port $DbPort --username $DbUser `
  --dbname $SourceDatabase --format=custom --no-owner --no-acl `
  --file $BackupFile --password
if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed' }

pg_restore --list $BackupFile
if ($LASTEXITCODE -ne 0) { throw 'Backup archive listing failed' }
Get-FileHash $BackupFile -Algorithm SHA256
```

Restore into a newly created, empty database on the test/staging server. Do not
add `--clean` or `--create`; the restore target must be new and must not
contain data:

```powershell
createdb --host $DbHost --port $DbPort --username $DbUser `
  --owner $DbUser --password $RestoreDatabase
if ($LASTEXITCODE -ne 0) { throw 'Restore database creation failed' }

pg_restore --host $DbHost --port $DbPort --username $DbUser `
  --dbname $RestoreDatabase --no-owner --no-acl --exit-on-error `
  --password $BackupFile
if ($LASTEXITCODE -ne 0) { throw 'pg_restore failed' }
```

Point the verifier process at the restored database. Supply the connection
password through the private `.env` or approved secret mechanism; the
`pg_dump`/`pg_restore` commands above prompt interactively. For a non-local
test host, add it only to `DB_ALLOWED_DEV_HOSTS` for the verifier session:

```powershell
$env:DB_ENV = 'development'
$env:DB_HOST = $DbHost
$env:DB_PORT = "$DbPort"
$env:DB_USER = $DbUser
$env:DB_NAME = $RestoreDatabase
$env:DB_ALLOWED_DEV_HOSTS = $DbHost

npm.cmd run db:hope:status
npm.cmd run db:hope:verify
npm.cmd run db:hope:verify:delete-checks
```

After PRs #241/#242 are integrated, also run the report and audit verifiers
against the restored database. Record the archive hash, restore target, server
version, command output, and any failures in the project-approved evidence
location. Keep the dump outside the repository and handle it as database data.
Do not delete the restore database until the test owner approves cleanup and
the target name has been independently confirmed.

## Migration and recovery rules

- Keep application and HOPE streams on separate databases.
- Apply migrations through `db/scripts/migrate.js`; it checks unique ordered
  filenames and SHA-256 checksums and runs each migration transactionally.
- Never edit an applied migration. Add a new forward migration for corrections.
- Back up before any approved staging change. Restore drills must target a new
  empty test database, not the source database.
- Record environment, database name, PostgreSQL version, migration status,
  seed status, verifier output, backup checksum, and restore result with the
  final sign-off.
