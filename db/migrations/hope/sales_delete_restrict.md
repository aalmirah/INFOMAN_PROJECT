# S4-DBA-05: Sales delete restrictions

The base HOPE schema in `001_hope_base_tables.sql` already declares both
`salesdetail_sales_fk` and `payment_sales_fk` with `ON DELETE RESTRICT`.
No schema migration is needed for this verification task.

## Confirm the configured delete actions

Run this read-only catalog query against the HOPE database:

```sql
SELECT
  conname,
  CASE confdeltype
    WHEN 'r' THEN 'RESTRICT'
    WHEN 'a' THEN 'NO ACTION'
    WHEN 'c' THEN 'CASCADE'
    WHEN 'n' THEN 'SET NULL'
    WHEN 'd' THEN 'SET DEFAULT'
  END AS on_delete
FROM pg_constraint
WHERE contype = 'f'
  AND (
    (conrelid = 'public.salesdetail'::regclass
      AND confrelid = 'public.sales'::regclass
      AND conname = 'salesdetail_sales_fk')
    OR
    (conrelid = 'public.payment'::regclass
      AND confrelid = 'public.sales'::regclass
      AND conname = 'payment_sales_fk')
  )
ORDER BY conname;
```

Expected:

```text
payment_sales_fk     | RESTRICT
salesdetail_sales_fk | RESTRICT
```

## Verify physical delete and soft-delete behavior

Run `npm run db:hope:verify:delete-checks` with `DB_ENV=development`. The
verifier also requires `DB_HOST` to be localhost or included in
`DB_ALLOWED_DEV_HOSTS`. It creates unique temporary sales with one detail row
or one payment row. Those child rows are inactive so the test does not alter
active sales/payment summaries; their presence must still prevent parent
deletion. It attempts physical deletes inside savepoints in one outer
transaction, checks SQLSTATE `23503` and the specific blocking constraint,
confirms the sale and child row remain, and confirms changing the sale status
to `Inactive` preserves the relationship. The outer transaction is rolled
back and the verifier checks that all test rows are gone.

Expected additional output:

```text
PASS salesdetail and payment foreign keys use ON DELETE RESTRICT: payment_sales_fk=RESTRICT, salesdetail_sales_fk=RESTRICT
PASS sales with a detail row reject physical DELETE: ... 23503/salesdetail_sales_fk ...
PASS rejected detail-linked DELETE preserves both rows: sales=1, details=1
PASS soft-deleting a sale preserves its detail row: status=Inactive, details=1
PASS soft-deleted sale with detail still rejects physical DELETE: ... 23503/salesdetail_sales_fk ...
PASS sales with a payment row reject physical DELETE: ... 23503/payment_sales_fk ...
PASS rejected payment-linked DELETE preserves both rows: sales=1, payments=1
PASS soft-deleting a sale preserves its payment row: status=Inactive, payments=1
PASS soft-deleted sale with payment still rejects physical DELETE: ... 23503/payment_sales_fk ...
PASS sales delete test fixtures rolled back: sales=0, details=0, payments=0
```

Sales should be soft-deleted by setting `status = 'Inactive'`; this keeps the
sale and its detail/payment history. Physical deletion must not cascade, even
when the sale or its children are inactive. A read-only view of the seeded
`T-001` relationships is:

```sql
SELECT s.transno, s.status,
       count(DISTINCT sd.prodcode) AS detail_rows,
       count(DISTINCT p.orno) AS payment_rows
FROM public.sales AS s
LEFT JOIN public.salesdetail AS sd ON sd.transno = s.transno
LEFT JOIN public.payment AS p ON p.transno = s.transno
WHERE s.transno = 'T-001'
GROUP BY s.transno, s.status;
```

Expected seeded result: `T-001 | Active | 4 | 1`.
