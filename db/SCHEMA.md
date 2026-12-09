# HOPE schema dictionary

This dictionary describes the standalone, status-based HOPE schema managed by
`db/migrations/hope/`. The numbered SQL migrations are authoritative; this
document is a navigation aid and is not generated from a live database. The
application migration stream and the legacy `database/schema.sql` are separate
and must not be applied to the HOPE database.

## Tables

| Table | Primary key | Purpose, important columns, and relationships |
|---|---|---|
| `employee` | `empno varchar(5)` | Employee names, gender, birth/hire/separation dates, `status`, and `stamp`. `status` is record lifecycle; `sepdate` records employment separation. |
| `job` | `jobcode varchar(5)` | Job descriptions plus `status` and `stamp`. |
| `department` | `deptcode varchar(5)` | Department name plus `status` and `stamp`. |
| `jobhistory` | `(empno, jobcode, effdate)` | Effective-dated `salary` and `deptcode`; foreign keys to `employee`, `job`, and `department` use `ON DELETE RESTRICT`. |
| `customer` | `custno varchar(5)` | `custname`, `address`, `payterm`, `status`, and `stamp`. `payterm` references `pay_terms`; customer codes use the `C-###` format. |
| `product` | `prodcode varchar(6)` | `description`, `unit`, `status`, and `stamp`. `unit` references `unit_of_measure`; product codes use the `P-###` format. |
| `pricehist` | `(effdate, prodcode)` | Effective-dated `unitprice`, `status`, and `stamp`; `prodcode` references `product` with `ON DELETE RESTRICT`. |
| `sales` | `transno varchar(8)` | `salesdate`, `custno`, `empno`, `status`, and `stamp`; customer and employee references use `ON DELETE RESTRICT`. |
| `salesdetail` | `(transno, prodcode)` | Sale line `quantity`, `status`, and `stamp`; references `sales` and `product` with `ON DELETE RESTRICT`. |
| `payment` | `orno varchar(8)` | Payment `paydate`, positive `amount`, `transno`, `status`, and `stamp`; the sale reference uses `ON DELETE RESTRICT`. |
| `pay_terms` | `pay_term` | Payment-term `label`, `sort_order`, `status`, and `stamp`. Inactive options are unavailable for new customer assignments. |
| `unit_of_measure` | `unit_code` | Unit `label`, `sort_order`, `status`, and `stamp`. Inactive options are unavailable for new product assignments. |
| `role` | `role_id` | Unique role `name`, description, `status`, and `stamp`. |
| `module` | `module_id` | Unique module `code` and `name`, `sort_order`, `status`, and `stamp`. |
| `rights` | `right_id` | Unique right `code`, `module_id`, `action`, label, `sort_order`, `status`, and `stamp`; module reference uses `ON DELETE RESTRICT`. |
| `app_user` | `user_id` | Account names/email, nullable `password_hash`, `role_id`, optional `employee_empno`, block/setup flags, lock/login fields, `status`, and `stamp`. Role and employee references use `ON DELETE RESTRICT`. |
| `user_permission` | `(user_id, right_id)` | User/right assignment, `granted_by`, `granted_at`, `status`, and `stamp`; all user/right references use `ON DELETE RESTRICT`. |
| `password_reset_token` | `id` | User, SHA-256 `token_hash`, `purpose`, creation/expiry/use timestamps, optional `requested_ip`, `status`, and `stamp`. Token hashes are unique; at most one active unused token per user and purpose is allowed. |
| `audit_log` | `audit_id` | `table_name`, `action`, `record_key`, JSONB old/new row values, `action_by`, and `action_at`. Migration 008 records customer/product status transitions. |
| `schema_migrations` | `filename` | Migration-runner metadata: SHA-256 `checksum` and `applied_at`. The runner creates this table in each database and rejects a file whose checksum changes after application. |

Business, access-control, and lookup records use `status = 'Active'` or
`'Inactive'` and a `stamp` where defined. Inactivation preserves history;
foreign keys prevent parent hard deletes while referenced children remain.
`audit_log` and `schema_migrations` are operational records and do not use that
lifecycle convention.

## Views

| Views | Purpose |
|---|---|
| `customer_management_admin`, `customer_active` | Customer management rows for Admin/Superadmin and active-only customer rows for permitted users. |
| `product_management_admin`, `product_active` | Product management and active-only product rows, including derived current-price data where defined. |
| `pricehist_management_admin`, `pricehist_active` | Price-history rows with role filtering and active-product/price rules. |
| `employee_current_assignment_admin`, `employee_current_assignment_active` | One employee row with the latest active job-history assignment effective by the current or separation date; admin view includes lifecycle metadata. |
| `v_user_effective_rights`, `v_module_right_counts` | Effective permission and module/right summary data. |
| `v_sales_line_amounts`, `v_sales_transaction_totals` | Active sale lines priced using the latest active price effective on the sale date; incomplete totals remain `NULL`. |
| `v_sales_transaction_balances`, `v_customer_balances` | Transaction balances from active payments and active-customer rollups; derived from source rows, not stored totals. |

Role-aware views depend on the transaction actor context and the permissions
defined in their migrations. Review each view definition before changing its
security mode or granting broader access. The report module's parameterized
queries are application-side query functions, not additional database views.

## Source migrations

- `001_hope_base_tables.sql`: core sales, customer/product, and HR tables.
- `003_user_management.sql` and `004_password_reset_token.sql`: role/right
  tables, accounts, assignments, and password-reset tokens.
- `007_customer_product_validation.sql`: payment-term and unit lookups and
  their customer/product constraints.
- `008_customer_product_delete_checks.sql` through
  `011_module_access_rights.sql`: audit, delete/restore, assignment, and
  module-access behavior.
- `012_sales_totals.sql` and `013_payment_balances.sql`: derived sales and
  payment views.

Update this dictionary alongside the migration that changes an object. For the
rebuild, backup, and restore procedure, see [`FINAL_REVIEW.md`](FINAL_REVIEW.md).
