# S4-DBA-02: Payment and customer balances

Migration `013_payment_balances.sql` adds two read-only views to the standalone
HOPE stream:

- `public.v_sales_transaction_balances` returns each transaction's sales
  total, sum of its active `payment` records, and remaining balance. Inactive
  sales remain visible for transaction history; inactive payments do not
  contribute to `total_paid`.
- `public.v_customer_balances` rolls up active sales and their active payments
  by customer. It includes active customers with no sales at zero, while
  excluding inactive customers and inactive sales.

Both views use `security_invoker`, so querying them does not bypass the
caller's table privileges or row-level security. Transaction and customer
balances remain `NULL` if any contributing active sale has an unknown total
because of an unpriced line; this avoids presenting a partial amount as
complete. An unpaid sale has `total_paid = 0` and a balance equal to its sale
total. An overpayment produces a negative balance (a customer credit).

## Example queries

```sql
SELECT transno, custno, sales_status, total_sales, total_paid, balance_due
FROM public.v_sales_transaction_balances
ORDER BY transno;

SELECT custno, total_sales, total_paid, balance_due, active_transaction_count
FROM public.v_customer_balances
ORDER BY custno;
```

With the accepted sample fixture, T-001 is partially paid (`$234.50 - $100.00
= $134.50`), T-002 and T-003 are fully paid, and inactive T-004 remains
visible with a `$178.00` transaction balance but is excluded from customer
rollups. Active customer balances are C-001 `$134.50`, C-002 `$0.00`, C-003
`$0.00`, and C-005 `$0.00`; inactive C-004 is not included.

## Apply and verify

Run against the separate HOPE development database:

```text
npm run db:hope:migrate
npm run db:hope:verify
```

The verifier checks transaction and customer totals, active/inactive status
handling, and rollback-only scenarios for an additional partial payment,
unpaid sale, and inactive payment.
