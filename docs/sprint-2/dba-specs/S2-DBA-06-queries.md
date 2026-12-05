# S2-DBA-06: Customer and Product Views and Queries

This reference documents PostgreSQL views and query patterns for the Sprint 2
Customers and Products screens. The authoritative objects are migrations
`005_customer_product_active_views.sql`, `006_customers_products_access.sql`,
`007_customer_product_validation.sql`, and
`008_customer_product_delete_checks.sql`.

The server must enforce role filtering. Page controls are not substitutes for
database filtering. Set `app.actor_user_id` transaction-locally before querying
the views.

## Actor Context

```sql
BEGIN;
SELECT set_config('app.actor_user_id', '123', true);
SELECT set_config('app.username', 'Backend Demo Admin', true);
-- Run module reads and status changes on this transaction.
COMMIT;
```

`app.actor_user_id` must be derived by trusted server code from the
authenticated session. Do not accept it as a client request parameter.
`app_actor_role()` returns an active role only for an active, unblocked app
user and active role; otherwise it returns `NULL`.

## Read Views

### Customer views

```sql
CREATE OR REPLACE VIEW public.customer_management_admin
WITH (security_barrier = true) AS
SELECT custno, custname, address, payterm, status, stamp
FROM public.customer
WHERE public.app_actor_role() IN ('Admin', 'Superadmin');

CREATE OR REPLACE VIEW public.customer_active
WITH (security_barrier = true) AS
SELECT custno, custname, address, payterm
FROM public.customer
WHERE public.app_actor_role() IN ('Admin', 'Superadmin', 'User')
  AND status = 'Active';
```

Admin and Superadmin use `customer_management_admin` to view all rows.
User uses `customer_active`; status and stamp are intentionally absent.

### Product views

```sql
CREATE OR REPLACE VIEW public.product_management_admin
WITH (security_barrier = true) AS
SELECT p.prodcode,
       p.description,
       p.unit,
       p.status,
       p.stamp,
       current_price.unitprice AS current_price
FROM public.product AS p
LEFT JOIN LATERAL (
  SELECT ph.unitprice
  FROM public.pricehist AS ph
  WHERE ph.prodcode = p.prodcode
    AND ph.status = 'Active'
    AND ph.effdate <= CURRENT_DATE
  ORDER BY ph.effdate DESC
  LIMIT 1
) AS current_price ON true
WHERE public.app_actor_role() IN ('Admin', 'Superadmin');

CREATE OR REPLACE VIEW public.product_active
WITH (security_barrier = true) AS
SELECT p.prodcode,
       p.description,
       p.unit,
       current_price.unitprice AS current_price
FROM public.product AS p
LEFT JOIN LATERAL (
  SELECT ph.unitprice
  FROM public.pricehist AS ph
  WHERE ph.prodcode = p.prodcode
    AND ph.status = 'Active'
    AND ph.effdate <= CURRENT_DATE
  ORDER BY ph.effdate DESC
  LIMIT 1
) AS current_price ON true
WHERE public.app_actor_role() IN ('Admin', 'Superadmin', 'User')
  AND p.status = 'Active';
```

`current_price` is derived on read. It is never stored on `PRODUCT`.
The price effective date must be on or before `CURRENT_DATE`.

### Price-history views

```sql
CREATE OR REPLACE VIEW public.pricehist_management_admin
WITH (security_barrier = true) AS
SELECT effdate, prodcode, unitprice, status, stamp
FROM public.pricehist
WHERE public.app_actor_role() IN ('Admin', 'Superadmin');

CREATE OR REPLACE VIEW public.pricehist_active
WITH (security_barrier = true) AS
SELECT ph.effdate, ph.prodcode, ph.unitprice
FROM public.pricehist AS ph
JOIN public.product AS p ON p.prodcode = ph.prodcode
WHERE public.app_actor_role() IN ('Admin', 'Superadmin', 'User')
  AND ph.status = 'Active'
  AND p.status = 'Active';
```

Price-history rows for an inactive product should not appear in the active
view. The migration 008 implementation additionally blocks restoring a price
row while its product is inactive.

## Customer Queries

### Active list

```sql
SELECT custno, custname, address, payterm
FROM public.customer_active
ORDER BY custname, custno;
```

### All list for Admin/Superadmin

```sql
SELECT custno, custname, address, payterm, status, stamp
FROM public.customer_management_admin
ORDER BY
  CASE status WHEN 'Active' THEN 0 ELSE 1 END,
  custname,
  custno;
```

### Filter by status in server code

```sql
-- Admin/Superadmin
SELECT custno, custname, address, payterm, status, stamp
FROM public.customer_management_admin
WHERE ($1 = 'All' AND status IN ('Active', 'Inactive'))
   OR ($1 = status)
ORDER BY custname, custno;

-- Every role: use the active view
SELECT custno, custname, address, payterm
FROM public.customer_active
ORDER BY custname, custno;
```

The parameter is `All`, `Active`, or `Inactive` for the Admin/Superadmin
query. The active customer view has no status column and already contains only
Active rows, so a separate status predicate is not needed for User.

### Search by code or keyword

```sql
-- Exact code
SELECT custno, custname, address, payterm, status, stamp
FROM public.customer_management_admin
WHERE custno = $1;

-- Keyword, using a parameterized prefix search
SELECT custno, custname, address, payterm, status, stamp
FROM public.customer_management_admin
WHERE custname ILIKE '%' || btrim($1) || '%'
   OR address ILIKE '%' || btrim($1) || '%'
ORDER BY custname, custno
LIMIT 100;
```

Normalize or reject an empty keyword in server code. Do not concatenate
untrusted text directly into SQL.

## Product Queries

### Active list

```sql
SELECT prodcode, description, unit, current_price
FROM public.product_active
ORDER BY description, prodcode;
```

### All list for Admin/Superadmin

```sql
SELECT prodcode, description, unit, status, stamp, current_price
FROM public.product_management_admin
ORDER BY
  CASE status WHEN 'Active' THEN 0 ELSE 1 END,
  description,
  prodcode;
```

### Filter by status

```sql
-- Admin/Superadmin
SELECT prodcode, description, unit, status, stamp, current_price
FROM public.product_management_admin
WHERE ($1 = 'All' AND status IN ('Active', 'Inactive'))
   OR ($1 = status)
ORDER BY description, prodcode;

-- User
SELECT prodcode, description, unit, current_price
FROM public.product_active
ORDER BY description, prodcode;
```

### Search by code or keyword

```sql
-- Exact code
SELECT prodcode, description, unit, status, stamp, current_price
FROM public.product_management_admin
WHERE prodcode = $1;

-- Admin/Superadmin keyword search
SELECT prodcode, description, unit, status, stamp, current_price
FROM public.product_management_admin
WHERE description ILIKE '%' || btrim($1) || '%'
   OR unit ILIKE '%' || btrim($1) || '%'
ORDER BY description, prodcode
LIMIT 100;

-- User keyword search
SELECT prodcode, description, unit, current_price
FROM public.product_active
WHERE description ILIKE '%' || btrim($1) || '%'
   OR unit ILIKE '%' || btrim($1) || '%'
ORDER BY description, prodcode
LIMIT 100;
```

## Price History Queries

### All history for one product

```sql
SELECT effdate, prodcode, unitprice, status, stamp
FROM public.pricehist_management_admin
WHERE prodcode = $1
ORDER BY effdate DESC;
```

### Active history for one product

```sql
SELECT effdate, prodcode, unitprice
FROM public.pricehist_active
WHERE prodcode = $1
  AND effdate <= $2
ORDER BY effdate DESC;
```

For the current price, use the latest row on or before today:

```sql
SELECT ph.unitprice AS current_price
FROM public.pricehist AS ph
WHERE ph.prodcode = $1
  AND ph.status = 'Active'
  AND ph.effdate <= CURRENT_DATE
ORDER BY ph.effdate DESC
LIMIT 1;
```

For a historical sale, replace `CURRENT_DATE` with `s.salesdate` in the
effective-price subquery. Never use the newest price regardless of date.

## Sales Total Query

This is the preserved guide calculation:

```sql
SELECT COALESCE(SUM(
         sd.quantity * effective_price.unitprice
       ), 0)::numeric(12,2) AS active_sales_total
FROM public.sales AS s
JOIN public.salesdetail AS sd
  ON sd.transno = s.transno
 AND sd.status = 'Active'
LEFT JOIN LATERAL (
  SELECT ph.unitprice
  FROM public.pricehist AS ph
  WHERE ph.prodcode = sd.prodcode
    AND ph.status = 'Active'
    AND ph.effdate <= s.salesdate
  ORDER BY ph.effdate DESC
  LIMIT 1
) AS effective_price ON true
WHERE s.status = 'Active';
-- Expected: 884.50
```

## Soft-Delete and Restore Queries

Before showing a confirm dialog, Admin/Superadmin code can call the read-only
helpers:

```sql
SELECT * FROM public.count_customer_children($1);
-- active_sales, delete_blocked

SELECT * FROM public.count_product_children($1);
-- active_salesdetail_lines, active_price_history, delete_blocked
```

Call these only from trusted server code. The status triggers are the
authoritative checks and must still be run even if the helper was used.

### Soft delete

```sql
UPDATE public.customer
SET status = 'Inactive'
WHERE custno = $1
  AND status = 'Active';

UPDATE public.product
SET status = 'Inactive'
WHERE prodcode = $1
  AND status = 'Active';
```

Customer delete is blocked with SQLSTATE `PZ001` if active sales exist.
Product delete is blocked with SQLSTATE `PZ001` if active sales-detail lines
exist. Product price history remains unchanged by this delete decision.

### Restore

```sql
UPDATE public.customer
SET status = 'Active'
WHERE custno = $1
  AND status = 'Inactive';

UPDATE public.product
SET status = 'Active'
WHERE prodcode = $1
  AND status = 'Inactive';

UPDATE public.pricehist
SET status = 'Active'
WHERE effdate = $1
  AND prodcode = $2
  AND status = 'Inactive';
```

Restoring a child under an inactive parent is blocked with SQLSTATE `PZ002`.
Use the parent-first order:

1. Restore the customer before a sale
2. Restore the employee and customer before a sale
3. Restore the sale and product before a sales-detail line
4. Restore the product before price history
5. Restore the sale before a payment

### Physical deletion

```sql
DELETE FROM public.customer WHERE custno = $1;
DELETE FROM public.product WHERE prodcode = $1;
DELETE FROM public.pricehist
WHERE effdate = $1 AND prodcode = $2;
```

These statements are rejected by triggers. Use status changes instead.

## Query Optimization

- Use exact primary-key lookup for code pages
- Put status in the role-specific view rather than trusting a page parameter
- Use `LIMIT 100` or server pagination for keyword and list queries
- Add page data by keyset pagination using `(custname, custno)` or
  `(description, prodcode)`, rather than large `OFFSET` values
- Reuse the existing `(status, custname)` and `(status, address)` indexes
- Reuse `(status, description)` and `(status, unit)` for product filters
- Reuse `(prodcode, effdate DESC)` for the latest effective price
- Reuse `(custno)`, `(prodcode)`, `(transno)`, and `(status)` foreign/delete
  helper indexes
- For a large database, consider a `pg_trgm` GIN index before tuning beyond
  correctness; verify with `EXPLAIN (ANALYZE, BUFFERS)`

Example join-plan checklist:

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT p.prodcode, p.description, ph.unitprice
FROM public.product AS p
LEFT JOIN LATERAL (
  SELECT ph.unitprice
  FROM public.pricehist AS ph
  WHERE ph.prodcode = p.prodcode
    AND ph.status = 'Active'
    AND ph.effdate <= CURRENT_DATE
  ORDER BY ph.effdate DESC
  LIMIT 1
) AS ph ON true
WHERE p.status = 'Active';
```

The plan should show indexed lookup of price history for each product. A
single sequential scan of `pricehist` for a very small fixture is acceptable;
measure on realistic production-like row counts before adding indexes.

## Verification

Run the repository verifiers:

```text
npm run db:hope:migrate
npm run db:hope:seed
npm run db:hope:verify
npm run db:hope:verify:delete-checks
```

Expected screenshot evidence:

| Check | Expected |
|---|---:|
| C-001..C-005 | 5 rows; C-004 Inactive |
| P-001..P-005 | 5 rows; P-004 Inactive |
| P-003 current price | 28.00 |
| P-004 current price | NULL |
| T-001 / T-002 / T-003 | 234.50 / 140.00 / 510.00 |
| Active-sales sum | 884.50 |
| Admin/Superadmin customer view | All rows including status/stamp |
| User customer view | Active rows only; no status/stamp |
| Admin/Superadmin product view | All rows including status/stamp |
| User product view | Active rows only; no status/stamp |
| Physical DELETE/TRUNCATE | Rejected |
