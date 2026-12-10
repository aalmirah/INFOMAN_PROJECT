# Customer, product, and price-history demo fixture

The demo SQL in `001_customer_product_demo.sql` inserts 20 customers, 20
products, and 39 price-history rows without changing the guide's C-001..C-005,
P-001..P-005, or any sales row. The reserved demo ranges are C-006..C-025 and
P-006..P-025. Re-running the seed is idempotent and restores the defined demo
values using `ON CONFLICT`.

The demo covers all active guide payment terms and product units, active and
inactive rows, one product with no prices (P-025), one Inactive price row
(P-024), and a future price for P-023. P-023's 2027-01-01 price is future
dated on the project demo date, 2026-12-05; its current price remains 445.00
from 2026-10-01. Demo history rows use the guide stamp style, including named
EDITED and DELETED examples.

## Run, verify, and reset

Apply the HOPE migrations and the default roles seed, then create an active
Admin/Superadmin before running the demo commands:

```text
npm run db:hope:migrate
npm run db:hope:seed
npm run db:seed:demo
npm run db:hope:seed:customers-products-demo
npm run db:hope:seed:customers-products-demo
npm run db:hope:verify:customers-products-demo
```

The demo seed command requires `DB_ENV=development` and
`DB_HOST=localhost`, `127.0.0.1`, `::1`, or a host explicitly listed in
`DB_ALLOWED_DEV_HOSTS`. This guard runs before opening a database connection.
It also requires an active Admin/Superadmin so re-seed status changes are
authorized and audited. Do not configure production or a shared
non-development database as an allowed host.

Expected counts after two seed runs:

| Table / range | Total | Active | Inactive |
|---|---:|---:|---:|
| All CUSTOMER | 25 | 22 | 3 |
| Demo CUSTOMER C-006..C-025 | 20 | 18 | 2 |
| All PRODUCT | 25 | 22 | 3 |
| Demo PRODUCT P-006..P-025 | 20 | 18 | 2 |
| All PRICEHIST | 48 | 47 | 1 |
| Demo PRICEHIST P-006..P-025 | 39 | 38 | 1 |

Expected price and sales assertions: 22 Active products have a current price
today; P-023 displays 445.00 today while its 470.00 price is future-dated;
P-025 has no price; P-024 has one Inactive price row. T-001, T-002, T-003, and
the total of active sales remain 234.50, 140.00, 510.00, and 884.50. The demo
SQL inserts no sales and uses effective dates after the guide's sales, so it
cannot change historical totals.

To reset the demo on a development database:

```text
npm run db:hope:reset:customers-products-demo
```

Type the exact database name when prompted. This is a soft reset: only demo
prices, products, and customers are marked Inactive. It does not issue
physical DELETE, drop objects, modify guide rows, or alter sales. Re-running
the seed restores the demo's intended statuses. The reset command has the
same development-host check as the seed.

## Screenshot checklist

Run these read-only queries after the seed. Capture the compact count table,
the P-023 history rows, and the final PASS lines from the verifier.

```sql
SELECT 'CUSTOMER' AS table_name, status, count(*) AS row_count
FROM public.customer
GROUP BY status
UNION ALL
SELECT 'PRODUCT', status, count(*)
FROM public.product
GROUP BY status
UNION ALL
SELECT 'PRICEHIST', status, count(*)
FROM public.pricehist
GROUP BY status
ORDER BY table_name, status;
-- CUSTOMER: Active 22, Inactive 3
-- PRODUCT: Active 22, Inactive 3
-- PRICEHIST: Active 47, Inactive 1

SELECT prodcode, effdate, unitprice, status, stamp
FROM public.pricehist
WHERE prodcode = 'P-023'
ORDER BY effdate;
-- 2026-10-01 | 445.00 | Active | current on 2026-12-05
-- 2027-01-01 | 470.00 | Active | future on 2026-12-05

SELECT prodcode, description, unit, current_price
FROM public.product_management_admin
WHERE prodcode = 'P-023';
-- Diagnostic Reagent Kit | kg | 445.00
```

The app screenshot checklist:

1. Admin/Superadmin Customers screen: show All rows, then filter `Active`,
   then `Inactive`; C-024 and C-025 should appear only in Inactive.
2. Admin/Superadmin Products screen: show All rows, then filter `Active`,
   then `Inactive`; P-024 and P-025 should appear only in Inactive.
3. Product P-023 details: show the current price 445.00, then its history
   showing 445.00 effective 2026-10-01 and 470.00 effective 2027-01-01.
4. Product P-024 history: show its Inactive price row.
5. Capture `npm run db:hope:verify:customers-products-demo` with all `PASS`
   lines, including unchanged sales totals.
