# S4-DBA-06: Final database review and recovery reference

## Scope and database separation

The project has independent database surfaces. Keep each configured
development database and migration stream separate:

| Surface | Migrations and checks |
|---|---|
| Standalone HOPE schema | `db/migrations/hope/`; `db:hope:*` npm scripts |
| Application PostgreSQL stream | `db/migrations/`; `db:application:*` npm scripts |
| Supabase application changes | `supabase/migration/`; apply through the team's approved Supabase workflow |

The migration runner stores filenames and checksums in
`schema_migrations`. It rejects a database whose history contains a migration
filename missing from the selected stream, and rejects checksum changes to
applied files. Never edit or remove an applied migration to make a rebuild
pass; correct a shared database with a new forward migration.

`database/schema.sql` is a legacy bootstrap script containing destructive
`DROP TABLE ... CASCADE` statements. It is not a migration or a rebuild
command. Never run it against a shared or production database.

## Rebuild and verification checklist

Before any database command, confirm the `.env` belongs to a disposable local
development database. Keep credentials private and never paste them into
commands or documentation.

For the standalone HOPE database, use the repository's supported scripts:

```text
npm run db:hope:status
npm run db:hope:migrate
npm run db:hope:status
npm run db:hope:seed
npm run db:hope:verify
npm run db:hope:verify:delete-checks
```

Expected: status shows zero pending migrations; verification exits
successfully. The seed command is repeat-safe only according to each seed's
documented conflict behavior; inspect its output and do not assume that it
overwrites or repairs existing rows.

For a separately prepared application database, the migration runner exposes
`npm run db:application:status` and
`npm run db:application:migrate`. This stream extends the existing
application schema and does not replace the Supabase migration workflow.
Confirm the required baseline schema, migrations, service roles, and
permissions with the team before applying it.

## Backup and restore

The root `package.json` does not define `db:hope:backup` or
`db:hope:restore` scripts. Do not rely on those npm commands. PostgreSQL's
native tools can create and inspect a custom-format archive; use them only
with approved connection settings and a destination protected as sensitive
data:

```text
pg_dump --format=custom --file=hope-before-change.dump --dbname=infoman_hope
pg_restore --list hope-before-change.dump
```

Restore only into a separately created, empty, disposable target database.
Verify the archive first, ensure required database roles and extensions are
available, then restore and validate migration history and application
behavior:

```text
createdb infoman_hope_restore
pg_restore --exit-on-error --dbname=infoman_hope_restore hope-before-change.dump
```

Do not use `pg_restore --clean` for this procedure. Never restore over the
source or a shared database as part of routine verification. Managed Supabase
backups and restores must follow the team's approved platform procedure.
Backups may contain personal and business data: store them securely and do
not commit or share the archive.

## Final sign-off

- [ ] Confirm the target database, owner, host, and migration stream before
      applying changes.
- [ ] Confirm all expected migration files are applied and checksums match.
- [ ] Run the appropriate focused verification scripts against a
      development database and record exact commands and results.
- [ ] Confirm query grants are limited to intended roles; `security_invoker`
      views require privileges on referenced relations as well as the view.
- [ ] Take and inspect an approved backup before any operation with
      destructive potential.
- [ ] Confirm no `.env`, dump, credentials, or database export is in the
      version-control diff.
- [ ] Record any unavailable tests or missing task-specific verifier rather
      than reporting them as passed.

This document is a procedure reference only. It does not run migrations,
take a backup, restore a database, or establish production readiness.
