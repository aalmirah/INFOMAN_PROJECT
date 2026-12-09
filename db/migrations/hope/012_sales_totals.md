# S4-DBA-01: Sales line amounts and transaction totals

Migration `012_sales_totals.sql` adds two read-only views to the standalone
HOPE stream:

- `public.v_sales_line_amounts` returns active `salesdetail` lines with their
  sale date/status, selected unit price, and line amount.
- `public.v_sales_transaction_totals` returns a row for every sale, including
  inactive sales, and sums its active detail-line amounts. Filter
  `sales_status = 'Active'` when calculating active sales.

The price lookup only considers active `pricehist` rows effective on or before
the sale date, choosing the greatest eligible `effdate`. An active detail line
with no eligible price is retained in the line view with `NULL` price/amount;
its transaction total is `NULL` and `unpriced_line_count` is nonzero rather
than silently reporting a partial total. Line amounts and transaction totals
use unrounded quantity-times-price products, matching the existing Sales RPC;
round only when presenting currency to users. Inactive detail lines are
excluded. Both views use
`security_invoker`, so querying them does not bypass the caller's table
privileges or row-level security.

## Example queries

```sql
SELECT transno, salesdate, prodcode, quantity, unitprice, line_total
FROM public.v_sales_line_amounts
ORDER BY transno, prodcode;

SELECT transno, salesdate, total_sales, unpriced_line_count
FROM public.v_sales_transaction_totals
ORDER BY transno;

SELECT CASE
         WHEN count(*) FILTER (WHERE unpriced_line_count > 0) > 0 THEN NULL
         ELSE coalesce(sum(total_sales), 0::numeric)
       END AS active_sales_total
FROM public.v_sales_transaction_totals
WHERE sales_status = 'Active';
```

With the accepted sample fixture, transaction totals are T-001 `$234.50`,
T-002 `$140.00`, T-003 `$510.00`, and T-004 `$228.00`. T-004 is inactive, so
the active-sales total is `$884.50`.

## Apply and verify

Run against the separate HOPE development database:

```text
npm run db:hope:migrate
npm run db:hope:verify
```

The verifier checks all four sample totals, effective-date pricing,
unpriced-line handling, and active-sales aggregation. It temporarily
deactivates one sample price and one detail line inside a transaction, checks
fallback/exclusion behavior, and rolls both changes back.
