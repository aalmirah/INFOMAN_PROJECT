# Student database setup (PostgreSQL)

This project uses PostgreSQL and a Node.js migration runner. Follow these steps
on Windows, macOS, or Linux. The npm commands are the same on all three
operating systems. No Docker is required.

## Repository layout

```text
.
|-- .env.example
|-- .gitignore
|-- package.json
|-- db
|   |-- README.md
|   |-- migrations
|   |   |-- 001_customer_product_active_views.sql
|   |   |-- 002_dev07_price_history.sql
|   |   |-- 003_dev07_price_history_restore.sql
|   |   `-- hope
|   |       |-- 001_hope_base_tables.sql
|   |       |-- 002_hope_sample_data.sql
|   |       |-- 003_user_management.sql
|   |       |-- 004_password_reset_token.sql
|   |       |-- 005_customer_product_active_views.sql
|   |       |-- 006_customers_products_access.sql
|   |       |-- 007_customer_product_validation.sql
|   |       |-- 008_customer_product_delete_checks.sql
|   |       |-- 009_employee_current_assignment.sql
|   |       |-- 013_hr_query_indexes.sql
|   |       |-- 013_hr_query_indexes.md
|   |       `-- README.md
|   |-- scripts
|   |   |-- migrate.js
|   |   |-- backup-hope.js
|   |   |-- seed.js
|   |   |-- verify.js
|   |   `-- verify-delete-checks.js
|   `-- seeds
|       `-- 001_default_roles_modules_rights.sql
`-- node_modules/                 (local only; ignored by Git)
```

The repository contains two independent, numbered PostgreSQL migration
streams. `db/migrations/` is the application stream; `db/migrations/hope/` is
the standalone HOPE Sprint 2 database stream, including its sample data and
customer/product rules. Use a separate development database for each stream:
the runner deliberately rejects a database that contains migration history
from the other stream. Keep the older `database/` SQL separate:
`database/schema.sql` is a destructive bootstrap script, not part of either
migration stream.

Customer payment-term and product-unit lookup tables, input constraints,
error codes, and verification are documented in
[migrations/hope/007_customer_product_validation.md](migrations/hope/007_customer_product_validation.md).
Soft-delete and restore rules are in
[migrations/hope/008_customer_product_delete_checks.md](migrations/hope/008_customer_product_delete_checks.md).

## Team database approach

| Approach | Advantages | Trade-offs |
|---|---|---|
| (a) Each student installs PostgreSQL locally | No shared credentials or network dependency; safe to reset; works offline | Each student installs and updates the same PostgreSQL major version |
| (b) One shared hosted free-tier database | Easy to compare integration results; no local server install | Shared credentials/data, network limits, free-tier changes, and destructive-command risk |
| (c) Local for daily work, shared for integration | Safe local development plus a common integration target | Requires both setups and careful protection of the shared database |

**Default: (a), local PostgreSQL for each student.** Supabase is also
PostgreSQL; the same migrations work there without Supabase-specific features.
Use PostgreSQL 16 or newer and the same migration files in filename order.
Migrations, not manual database edits, define the schema. Never use
`db:reset` against a shared database.

## Setup

### 1. Install the tools

Install **Node.js 20 LTS or newer** and **PostgreSQL 16 or newer**. For
PostgreSQL, install the server and command-line tools (`psql`, `pg_dump`,
`pg_restore`, `createdb`, and `dropdb`) using the
official installer for your operating system or your operating system's
package manager. Keep the PostgreSQL server running.

Check the tools:

```text
node --version
npm --version
psql --version
```

Expected: Node reports `v20` or newer, npm reports its version, and `psql`
reports PostgreSQL `16` or newer. If PowerShell blocks the `npm` shim on
Windows, run the same npm commands below as `npm.cmd run ...`.

### 2. Create separate development databases and the app user

Open `psql` as the PostgreSQL administrator (`postgres` on a typical local
installation):

```text
psql -U postgres -d postgres
```

At the `postgres=#` prompt, create a login used only by this project and make
it the owner of the development database. Replace the sample password with a
strong local password. The app role needs ownership of this database so it
can create project tables during migrations; do not use this account as a
server administrator.

```sql
CREATE ROLE infoman_app LOGIN PASSWORD 'replace-with-a-strong-local-password';
CREATE DATABASE infoman_project OWNER infoman_app;
CREATE DATABASE infoman_hope OWNER infoman_app;
\q
```

Expected: `CREATE ROLE`, two `CREATE DATABASE` results, then the `psql` session closes.
If the role or database already exists, do not delete it blindly; ask the team
or use the existing local setup.

The reset command is intentionally separate and destructive. To use it, set
`DB_RESET_USER` and `DB_RESET_PASSWORD` to a local PostgreSQL administrator
account that can drop/create databases and assign ownership to `infoman_app`.
Do not grant extra privileges to `infoman_app` just to enable reset.

### 3. Clone the repository

```text
git clone https://github.com/aalmirah/INFOMAN_PROJECT.git
cd INFOMAN_PROJECT
```

Expected: Git checks out the project and the working directory is the
repository root (the folder containing `package.json`).

### 4. Create your private `.env`

From the repository root, copy the committed template with this cross-platform
Node command:

```text
node -e "require('node:fs').copyFileSync('.env.example', '.env')"
```

Expected: no output and a new `.env` file. Open `.env` in a text editor, set
`DB_PASSWORD` to the password for `infoman_app`, and keep `DB_ENV=development`,
`DB_HOST=localhost`, `DB_PORT=5432`, and `DB_SSL=disable` for a standard local
installation. Set `DB_NAME=infoman_hope` when running the HOPE commands in
this guide; use `DB_NAME=infoman_project` for the separate application
database. Only set `DB_RESET_USER` and `DB_RESET_PASSWORD` if you intend to use the
local reset or HOPE restore command. `.env` is ignored by Git; never commit it
or send its contents to teammates.

### 5. Install project dependencies

Run from the repository root:

```text
npm ci
```

Expected: npm installs the locked `pg` and `dotenv` dependencies and finishes
without errors.

### 6. Choose a migration stream and apply it

```text
npm run db:hope:status
npm run db:hope:migrate
```

For the standalone HOPE Sprint 2 database, set `.env`'s `DB_NAME` to that
database. On a new HOPE database, the migration output ends with:

```text
Applied 008_customer_product_delete_checks.sql
Applied 009_employee_current_assignment.sql
Applied 013_hr_query_indexes.sql
Migrations complete. Applied 10 migration(s).
```

The count above is for a checkout with migrations 001-009 and 013. If the
separately reviewed legacy Department mutation is needed, it is maintained at
`supabase/migration/dev09_department_actor_mutations.sql`; it is not part of
the standalone HOPE migration stream and must only be applied to a database
whose legacy Department schema and triggers match its preflight.

For the application stream, configure `DB_NAME` for its separate database and
use `npm run db:application:status` and `npm run db:application:migrate`.
The legacy `db:migrate` and `db:status` commands remain aliases for that
application stream. That stream extends the application's existing Sprint 1
schema and does not create the standalone HOPE tables; follow the application's
schema setup before applying it. Never apply both streams to one database.

### 7. Load HOPE seed data

```text
npm run db:hope:seed
```

Expected:

```text
Ran 001_default_roles_modules_rights.sql
Seeding complete. Ran 1 seed file(s).
```

Seeds are repeat-safe and run in filename order, each in its own transaction.

### 8. Verify migrations, sample data, and server version

```text
npm run db:hope:status
npm run db:hope:verify
npm run db:hope:verify:delete-checks
```

Expected status after setup:

```text
applied  001_hope_base_tables.sql
applied  002_hope_sample_data.sql
applied  003_user_management.sql
applied  004_password_reset_token.sql
applied  005_customer_product_active_views.sql
applied  006_customers_products_access.sql
applied  007_customer_product_validation.sql
applied  008_customer_product_delete_checks.sql
applied  009_employee_current_assignment.sql
applied 013_hr_query_indexes.sql
Status complete. 0 pending.
```

On a fresh database with all Sprint 3 database migrations present, migrations
009-013 apply in filename order. If 013 has already been applied before 010-012
are merged, the runner applies newly available migrations afterward; review
the combined migration order before promoting that database.

`db:hope:verify` prints `PASS` lines for the guide fixture and role-based view
checks. Expected key values: C-001..C-005 and P-001..P-005 are present; C-004
and P-004 are Inactive; P-003 current price is 28.00; P-004 has no current
price; sales totals are T-001 234.50, T-002 140.00, T-003 510.00; active sales
total 884.50. It also checks User views hide `status` and `stamp` and that
DELETE/TRUNCATE are rejected without changing fixture data. Constraint tests
report PASS for valid legacy/guide values and print SQLSTATE plus database
error message for rejected values, including `Net 99`, `bananas`, empty names,
negative prices, missing effective dates, and malformed codes. All test writes
are rolled back.

To confirm the connected database version, run `SHOW server_version;` in
`psql` using the connection settings from `.env`. Expected: PostgreSQL `16` or
newer. The status command lists migrations as `applied` or `pending` and ends
with the number pending. The Task 04 verifier rolls back all test mutations
and reports delete blockers, restore guards, audit stamps, hard-delete
rejection, and the unchanged 884.50 active-sales total.

### 9. Back up and restore the standalone HOPE database

These commands are development-only and require `DB_ENV=development` and a
local database host (or a host explicitly allowed by `DB_ALLOWED_DEV_HOSTS`).
They identify the source by its HOPE migration history, so they refuse the
separate application database. Ensure the PostgreSQL command-line tools are
on `PATH`, or set `PG_BIN_DIR` to their installation directory.

Create a custom-format archive in the ignored `db/backups/` directory:

```text
npm run db:hope:backup
npm run db:hope:backup -- --output db/backups/hope-before-change.dump
```

The default filename contains a UTC timestamp. Existing output files are
never overwritten. The script validates the archive with `pg_restore --list`
before publishing it. Backups may contain sensitive database data: keep them
private, store them securely, and never commit or share them.

Restore into a **new** database rather than replacing the source:

```text
npm run db:hope:restore -- --input db/backups/hope-before-change.dump --target-db infoman_hope_restore
```

Restore requires `DB_RESET_USER` and `DB_RESET_PASSWORD` to create the new
database, which is owned by `DB_USER`. The archive contains one database,
not cluster-wide roles; create `DB_USER` and any other required roles first
using the setup instructions above. It refuses protected database names,
the configured source name, and names that already exist. Restore runs in a
single transaction, verifies the restored HOPE migration history and core
tables, and removes the newly created target if restore fails. The source
database is not modified. To validate the restored copy, temporarily set
`DB_NAME=infoman_hope_restore` in `.env`, then run `npm run db:hope:status`,
`npm run db:hope:verify`, and `npm run db:hope:verify:delete-checks`.

The index plan test uses synthetic rows and refreshes planner statistics; run
it only in a disposable test database, as documented in
[`migrations/hope/013_hr_query_indexes.md`](migrations/hope/013_hr_query_indexes.md).

## Available commands

| Command | Purpose |
|---|---|
| `npm run db:application:migrate` | Apply application-stream migrations |
| `npm run db:application:status` | Show application-stream migration status |
| `npm run db:hope:migrate` | Apply standalone HOPE migrations |
| `npm run db:hope:status` | Show HOPE migration status |
| `npm run db:hope:backup` | Create and validate a custom-format HOPE database archive |
| `npm run db:hope:restore` | Restore a HOPE archive into a new development database |
| `npm run db:hope:seed` | Load repeat-safe HOPE role/module/right seed data |
| `npm run db:hope:verify` | Verify HOPE fixtures, prices, totals, role filters, and constraints |
| `npm run db:hope:verify:delete-checks` | Verify delete/restore rules and audit behavior; rollback test writes |
| `npm run db:migrate` / `npm run db:status` | Backward-compatible aliases for the application stream |
| `npm run db:seed` / `npm run db:verify` | Existing seed/verify aliases for the configured database |
| `npm run db:seed:team` | Bootstrap teammate accounts from a local ignored CSV |
| `npm run db:seed:demo` | Add optional development demo accounts |
| `npm run db:issue-setup-links` | Issue password-setup links in development |
| `npm run db:check-sql-secrets` | Check staged SQL for accidental credential material |
| `npm run db:reset` | Drop and recreate the configured development database after confirmation |

Each migration runs in its own transaction. The runner records the migration
filename and SHA-256 checksum in `schema_migrations`; it refuses to continue
if an applied file changes or disappears. The reset command requires
`DB_ENV=development`, asks you to type the exact database name, refuses
protected PostgreSQL databases, and refuses every host except localhost or
one explicitly listed in `DB_RESET_ALLOWED_HOSTS`. Leave that allowlist empty
for this local setup.

## Troubleshooting

| Problem | What to check / do |
|---|---|
| Port in use | Check whether PostgreSQL is already running and which port it uses. Set `DB_PORT` in `.env` to the server's actual port; do not start a second server on the same port. |
| Authentication failed | Check `DB_USER`, `DB_PASSWORD`, and `DB_HOST` in `.env`; confirm the role can log in and that the password matches. Do not paste credentials into chat or Git. |
| Permission denied | Confirm the database exists and is owned by `infoman_app`. The app role needs permission to create and alter project objects in this database. Reset and HOPE restore also need their separate admin credentials. |
| Migration checksum mismatch | Do not edit an applied migration. Restore the exact file from version control, then put the schema change in a new migration. |
| Wrong engine version | Run `psql --version` and `SHOW server_version;`. Install/use PostgreSQL 16 or newer and have every teammate use the same major version. |

## Team rules

1. **Never edit an applied migration.** Add a new migration file instead.
2. Keep **one migration per pull request** so schema changes are reviewable.
3. **Pull the latest changes before choosing a migration number.**
4. If two people chose the same number, coordinate before merging. Keep the
   number on the migration already merged/applied; rename the other
   not-yet-applied migration to the next unused number, update any references,
   and re-run `npm run db:status`. Never rename or edit an applied migration.