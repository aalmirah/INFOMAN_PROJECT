# S4-DBA-02: Payment and customer balance design reference

## Scope and implementation

This document describes the intended read-only payment and customer balance
views for the standalone HOPE schema, building on the sales totals defined
for Task 1:

| View | Result |
|---|---|
| `public.v_sales_transaction_balances` | One row per sale, with customer, sale status, sales total, active payment total, and balance due. Inactive sales remain visible for transaction history. |
| `public.v_customer_balances` | One row per active customer, aggregating active sales and payments. Active customers without sales appear with zero totals; inactive customers and inactive sales are excluded. |

`total_paid` should sum only rows whose `payment.status` is `Active`. A
transaction with an unpriced active detail line should have an unknown
(`NULL`) sales total and balance, rather than a partial total. An unpaid sale
should have zero paid and a balance equal to its sale total; an overpayment
can produce a negative balance.

The underlying sales total uses the latest active price effective on or before
the sale date. Inactive detail lines and inactive payment records do not
contribute.

## Example queries

```sql
SELECT transno, custno, sales_status, total_sales, total_paid, balance_due
FROM public.v_sales_transaction_balances
ORDER BY transno;

SELECT custno, total_sales, total_paid, balance_due, active_transaction_count
FROM public.v_customer_balances
ORDER BY custno;
```

With the accepted HOPE sample fixture, T-001 is partially paid: `$234.50 -
$100.00 = $134.50`. T-002 and T-003 are fully paid. Inactive T-004 remains
visible with a `$178.00` transaction balance and does not appear in customer
rollups. Active customers C-001, C-002, C-003, and C-005 have balances of
`$134.50`, `$0.00`, `$0.00`, and `$0.00`, respectively.

## Permissions

The proposed views use `security_invoker`; they do not bypass the querying
role's privileges or row-level security. Do not grant access to `PUBLIC` by
default. A reader needs `SELECT` on both the balance views and the referenced
relations, including the underlying sales, detail, price-history, payment,
and customer relations and intermediate sales views. Grant only the required
privileges to the specific intended role. A grant on the balance view alone
is insufficient.

## Implementation and verification

This is a documentation-only deliverable. It adds no SQL migration, database
objects, or persistent role grants. The example queries above are
documentation examples, not executable migration files. Apply or verify the
design only after its implementation is available, against a separate
development HOPE database:

```text
npm run db:hope:migrate
npm run db:hope:status
npm run db:hope:verify
```

The implementation verifier should cover sample balances, active/inactive
handling, incomplete sales, and rollback-only payment scenarios. It should
not configure persistent grants implicitly. Do not apply status-based HOPE
migrations to the separate application schema.
