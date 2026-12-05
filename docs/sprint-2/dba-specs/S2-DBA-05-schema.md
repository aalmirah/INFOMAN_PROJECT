# S2-DBA-05: Customer and Product Database Schema

This specification documents the PostgreSQL schema used by the Sprint 2
Customers and Products modules. The authoritative definitions are migrations
`001_hope_base_tables.sql`, `007_customer_product_validation.sql`, and
`008_customer_product_delete_checks.sql` under `db/migrations/hope/`.

The database engine is PostgreSQL 16 or newer. No Supabase-specific feature is
required. The schema uses soft deletion: module records remain in place and
their `status` is changed to `Inactive`.

## Entity Summary

| Entity | Primary key | Purpose | Status/stamp |
|---|---|---|---|
| `CUSTOMER` | `custno varchar(5)` | Customer master data and payment terms | Yes |
| `PRODUCT` | `prodcode varchar(6)` | Product master data and unit of measure | Yes |
| `PRICEHIST` | `(effdate, prodcode)` | Historical and future effective prices | Yes |
| `PAY_TERMS` | `pay_term varchar(20)` | Payment-term catalogue for dropdown choices | Yes |
| `UNIT_OF_MEASURE` | `unit_code varchar(16)` | Product-unit catalogue for dropdown choices | Yes |
| `SALES` | `transno varchar(8)` | Sale header and customer/employee references | Yes |
| `SALESDETAIL` | `(transno, prodcode)` | Product lines belonging to sales | Yes |
| `PAYMENT` | `orno varchar(8)` | Payments applied to sales | Yes |
| `AUDIT_LOG` | `audit_id bigint identity` | Append-oriented status audit trail | `action_at` only |

Current price is derived data. It is not stored in `PRODUCT`; it is selected
from active `PRICEHIST` rows whose effective date is not in the future.

```mermaid
erDiagram
    CUSTOMER ||--o{ SALES : "has"
    EMPLOYEE ||--o{ SALES : "records"
    SALES ||--o{ SALESDETAIL : "contains"
    PRODUCT ||--o{ SALESDETAIL : "is sold in"
    PRODUCT ||--o{ PRICEHIST : "has"
    SALES ||--o{ PAYMENT : "is paid by"
    PAY_TERMS ||--o{ CUSTOMER : "defines payterm"
    UNIT_OF_MEASURE ||--o{ PRODUCT : "defines unit"
```

## Customer Table

PostgreSQL object: `public.customer`

| Column | Type | Nullability | Default / constraint | Description |
|---|---|---|---|---|
| `custno` | `varchar(5)` | NOT NULL | Primary key; `^C-[0-9]{3}$` | Guide format is C-### |
| `custname` | `varchar(30)` | NOT NULL | Trimmed and non-empty | Customer/company name |
| `address` | `varchar(50)` | NOT NULL | Required | Customer address |
| `payterm` | `varchar(20)` | NOT NULL | FK to `pay_terms(pay_term)` | Stored payment-term code |
| `status` | `varchar(8)` | NOT NULL | `Active`; `Active` or `Inactive` | Soft-delete state |
| `stamp` | `varchar(80)` | NOT NULL | Manila-time CREATED stamp | Record action stamp |

Primary and foreign keys:

- `PRIMARY KEY (custno)`
- `FOREIGN KEY (payterm) REFERENCES pay_terms(pay_term)`
- `FOREIGN KEY` enforcement is `NOT VALID` during migration 007 and is
  then explicitly validated

Checks:

- `custno ~ '^C-[0-9]{3}$'`
- `custname <> '' AND custname = btrim(custname)`
- `payterm` must exist in `pay_terms`
- For inserts and updates, a trigger rejects payment terms with
  `status <> 'Active'`
- `status IN ('Active', 'Inactive')`

Search note: composite indexes support status-first customer name/address
queries. The primary-key index supports exact code lookup.

## Product Table

PostgreSQL object: `public.product`

| Column | Type | Nullability | Default / constraint | Description |
|---|---|---|---|---|
| `prodcode` | `varchar(6)` | NOT NULL | Primary key; `^P-[0-9]{3}$` | Guide format is P-### |
| `description` | `varchar(30)` | NOT NULL | Trimmed and non-empty | Product description |
| `unit` | `varchar(16)` | NOT NULL | FK to `unit_of_measure(unit_code)` | Stored unit code |
| `status` | `varchar(8)` | NOT NULL | `Active`; `Active` or `Inactive` | Soft-delete state |
| `stamp` | `varchar(80)` | NOT NULL | Manila-time CREATED stamp | Record action stamp |

Primary and foreign keys:

- `PRIMARY KEY (prodcode)`
- `FOREIGN KEY (unit) REFERENCES unit_of_measure(unit_code)`

Checks:

- `prodcode ~ '^P-[0-9]{3}$'`
- `description <> '' AND description = btrim(description)`
- `unit` must exist in `unit_of_measure`
- For inserts and updates, a trigger rejects units with
  `status <> 'Active'`
- `status IN ('Active', 'Inactive')`

No `current_price` column belongs to this table. The derived current price is
calculated in the role-filtered product views.

## Price History Table

PostgreSQL object: `public.pricehist`

| Column | Type | Nullability | Default / constraint | Description |
|---|---|---|---|---|
| `effdate` | `date` | NOT NULL | Required effective date | Date the price becomes effective |
| `prodcode` | `varchar(6)` | NOT NULL | FK to `product(prodcode)` | Product key |
| `unitprice` | `numeric(10,2)` | NOT NULL | `unitprice >= 0` | Stored historical price |
| `status` | `varchar(8)` | NOT NULL | `Active`; `Active` or `Inactive` | Soft-delete state |
| `stamp` | `varchar(80)` | NOT NULL | Manila-time stamp | Record action stamp |

Primary and foreign keys:

- `PRIMARY KEY (effdate, prodcode)`
- `FOREIGN KEY (prodcode) REFERENCES product(prodcode) ON DELETE RESTRICT`

Checks:

- `effdate IS NOT NULL`
- `unitprice IS NOT NULL`
- `unitprice >= 0`
- `status IN ('Active', 'Inactive')`

Historical totals must calculate the price as of the sale date:

```sql
SELECT ph.unitprice
FROM public.pricehist AS ph
WHERE ph.prodcode = $1
  AND ph.status = 'Active'
  AND ph.effdate <= $2
ORDER BY ph.effdate DESC
LIMIT 1;
```

## Lookup Tables

### `public.pay_terms`

| Column | Type | Constraint |
|---|---|---|
| `pay_term` | `varchar(20)` | Primary key |
| `label` | `varchar(50)` | NOT NULL; trimmed and non-empty |
| `sort_order` | `integer` | NOT NULL; `sort_order >= 0` |
| `status` | `varchar(8)` | NOT NULL; Active or Inactive |
| `stamp` | `varchar(80)` | NOT NULL |

Seeded values include `COD`, `Net 15`, `Net 30`, `Net 45`, `Prepaid`, and
legacy values `30D` and `45D`. Active rows are the server-side source for
customer dropdown choices.

### `public.unit_of_measure`

| Column | Type | Constraint |
|---|---|---|
| `unit_code` | `varchar(16)` | Primary key |
| `label` | `varchar(50)` | NOT NULL; trimmed and non-empty |
| `sort_order` | `integer` | NOT NULL; `sort_order >= 0` |
| `status` | `varchar(8)` | NOT NULL; Active or Inactive |
| `stamp` | `varchar(80)` | NOT NULL |

Seeded values include `pcs`, `can`, `pair`, `meter`, `box`, `kg`, `liter`,
and legacy codes `pc`, `ea`, `mtr`, `pkg`, and `ltr`.

Lookup rows should be deactivated rather than deleted. DELETE and TRUNCATE
are blocked on both lookup tables.

## Transaction and Delete-Guard Relationships

| Child table | Foreign key | Delete/restore rule |
|---|---|---|
| `SALES.custno` | `CUSTOMER(custno)` | Customer cannot soft-delete with active sales |
| `SALES.empno` | `EMPLOYEE(empno)` | Sale restore requires an active employee |
| `SALESDETAIL.transno` | `SALES(transno)` | Detail restore requires an active sale |
| `SALESDETAIL.prodcode` | `PRODUCT(prodcode)` | Product cannot soft-delete with active sale-detail lines |
| `PRICEHIST.prodcode` | `PRODUCT(prodcode)` | Price restore requires an active product |
| `PAYMENT.transno` | `SALES(transno)` | Payment restore requires an active sale |

Physical DELETE and TRUNCATE are blocked for `CUSTOMER`, `PRODUCT`, and
`PRICEHIST`. Product deletion leaves active price rows unchanged unless
their individual status is separately changed.

## Indexing Strategy

The base migration creates these indexes:

| Table | Index | Intended workload |
|---|---|---|
| `customer` | `(status)` | Active/Inactive filtering |
| `customer` | `(status, custname)` | Status-filtered name search |
| `customer` | `(status, address)` | Status-filtered address search |
| `product` | `(status)` | Active/Inactive filtering |
| `product` | `(status, description)` | Status-filtered description search |
| `product` | `(status, unit)` | Status-filtered unit search |
| `pricehist` | `(status)` | Active/Inactive history filtering |
| `pricehist` | `(prodcode, effdate DESC)` | Latest effective price lookup |
| `sales` | `(status)`, `(custno)`, `(empno)` | Delete guards and relationships |
| `salesdetail` | `(status)`, `(transno)`, `(prodcode)` | Delete guards and sale-line joins |
| `payment` | `(status)`, `(transno)` | Payment joins and restore guards |

Recommended query shape:

- Filter status as early as possible; put `status = 'Active'` in the
  role-filtered view or in the view-backed query
- Search exact customer/product codes with primary-key equality
- Use `ILIKE` only for short keyword searches and add a trigram index if
  keyword volume makes sequential scans unacceptable
- For price lookup, join `PRODUCT` to `PRICEHIST` by `prodcode` and sort
  `effdate DESC`
- Do not add a stored `current_price` index or column
- Add a PostgreSQL `pg_trgm` GIN index only after query plans show name or
  description `ILIKE '%term%'` as an execution bottleneck

Example supporting indexes for optional full-text-style keyword search:

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS customer_custname_trgm_idx
  ON public.customer USING gin (custname gin_trgm_ops);
CREATE INDEX IF NOT EXISTS product_description_trgm_idx
  ON public.product USING gin (description gin_trgm_ops);
```

These extensions are optional and should not be added to Supabase-only
syntax. Trigram indexes are not required for correctness.

## Server-Side Role Views

| View | Admin/Superadmin | User |
|---|---|---|
| `customer_management_admin` | All customer rows including status/stamp | No rows |
| `customer_active` | Active customer rows | Active rows without status/stamp |
| `product_management_admin` | All product rows, status/stamp, and derived current price | No rows |
| `product_active` | Active product rows with derived current price | Active rows without status/stamp |
| `pricehist_management_admin` | All price history including status/stamp | No rows |
| `pricehist_active` | Active price history | Active history without status/stamp |

The trusted application sets `app.actor_user_id` for the same database
transaction as the read. `app_actor_role()` fails closed if the account or role
is missing, inactive, or blocked.

## Migration and Rollback

- Never edit an applied migration
- Add a forward migration for future schema changes
- Add lookup values by inserting/updating seed or lookup rows
- Deactivate lookup choices instead of deleting them
- For a disposable development database, reset and reapply migrations 001
  through 008
- Do not run reset against a shared or hosted database
