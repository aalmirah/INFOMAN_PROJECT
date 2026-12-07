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
|   |       |-- 010_department_actor_mutations.sql
|   |       `-- README.md
|   |-- scripts
|   |   |-- migrate.js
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
PostgreSQL, install the server and command-line client (`psql`) using the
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
database. Only set `DB_RESET_USER` and `DB_RESET_PASSWORD` if you intend to
use the local reset command. `.env` is ignored by Git; never commit it or send
its contents to teammates.

### 5. Install project dependencies

Run from the repository root:

```text
npm ci
```

Expected: npm installs the locked `pg` and `dotenv` dependencies and finishes
without errors.

### 6. Choose a migration stream

```text
npm run db:hope:status
```

The standalone HOPE Sprint 2 migration stream has a status-based Department
schema and does not contain the five legacy Department triggers required by
migration 010. That migration now fails its preflight on this stream by
design. Do not run `npm run db:hope:migrate` against a fresh standalone HOPE
database expecting migration 010 to apply; use only the separately reviewed
Supabase migration against a database whose existing Department schema and
triggers match its preflight.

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

### 8. Load HR development demo data

After applying HOPE migrations and loading the role/module/right seed above,
run:

```text
npm run db:hope:seed:hr-demo
```

This development-only command requires `DB_ENV=development` and a local
database host (or an explicitly allowed development host). It adds four
departments, seven jobs, seven employees, and 13 job-history entries covering
promotions, transfers, salary changes, a separated employee, an inactive
employee with active history, an employee with only inactive history, and an
employee with no history. It also creates linked Admin and User demo accounts
and example HR permissions. The accounts have no password; use the existing
development setup-link flow if sign-in is needed. The seed does not modify
`002_hope_sample_data.sql`, the base role/right seed, or the general demo seed.
Existing department, job, employee, and history rows with the same keys are
left unchanged; demo account details are refreshed on rerun and the
permissions are reactivated if needed.

Run the rollback-only fixture check with `psql` against the seeded HOPE
database:

```text
psql -h localhost -p 5432 -U infoman_app -d infoman_hope -f tests/s3-dba-05-hr-demo-seed.sql
```

The check validates the scenario data, employee links, and effective
permission differences between the demo Admin and User.

### 9. Verify migrations, sample data, and server version

```text
npm run db:hope:status
npm run db:hope:verify
npm run db:hope:verify:delete-checks
```

For a standalone HOPE database that already has migrations 001-009 applied,
migration 010 is expected to remain pending because the schema and trigger
preflight intentionally do not match. The Department correction does not
change the standalone HOPE tables. Do not execute the HOPE migration command
until migration 010 has been replaced by a migration appropriate for that
separate schema.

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

## Available commands

| Command | Purpose |
|---|---|
| `npm run db:application:migrate` | Apply application-stream migrations |
| `npm run db:application:status` | Show application-stream migration status |
| `npm run db:hope:migrate` | Apply standalone HOPE migrations |
| `npm run db:hope:status` | Show HOPE migration status |
| `npm run db:hope:seed` | Load repeat-safe HOPE role/module/right seed data |
| `npm run db:hope:seed:hr-demo` | Add HR demo records, linked development accounts, and sample permissions |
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
| Permission denied | Confirm the database exists and is owned by `infoman_app`. The app role needs permission to create and alter project objects in this database. Reset also needs its separate admin credentials. |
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