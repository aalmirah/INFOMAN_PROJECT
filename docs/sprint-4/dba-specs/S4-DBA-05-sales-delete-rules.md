# S4-DBA-05: Sales delete restrictions

## Scope and existing schema

The standalone, status-based HOPE schema defines two non-cascading foreign
keys to `sales` in `db/migrations/hope/001_hope_base_tables.sql`:

| Constraint | Child relation | Delete behavior |
|---|---|---|
| `salesdetail_sales_fk` | `salesdetail.transno` | `ON DELETE RESTRICT` |
| `payment_sales_fk` | `payment.transno` | `ON DELETE RESTRICT` |

These foreign keys preserve sale history: a sale with any linked detail or
payment row cannot be physically deleted. The restriction applies regardless
of whether the child row is `Active` or `Inactive`. This S4-DBA-05 document is
a reference only; it adds no migration, verifier code, or constraint.

## Confirm the installed constraints

Use this read-only catalog query against the standalone HOPE development
database:

```sql
SELECT constraint_row.conname,
       child.relname AS child_table,
       parent.relname AS parent_table,
       CASE constraint_row.confdeltype
         WHEN 'r' THEN 'RESTRICT'
         WHEN 'a' THEN 'NO ACTION'
         WHEN 'c' THEN 'CASCADE'
         WHEN 'n' THEN 'SET NULL'
         WHEN 'd' THEN 'SET DEFAULT'
       END AS on_delete
FROM pg_catalog.pg_constraint AS constraint_row
JOIN pg_catalog.pg_class AS child
  ON child.oid = constraint_row.conrelid
JOIN pg_catalog.pg_class AS parent
  ON parent.oid = constraint_row.confrelid
WHERE constraint_row.contype = 'f'
  AND parent.oid = 'public.sales'::regclass
  AND constraint_row.conname IN (
    'salesdetail_sales_fk',
    'payment_sales_fk'
  )
ORDER BY constraint_row.conname;
```

Expected: two rows, `salesdetail_sales_fk | salesdetail | sales | RESTRICT`
and `payment_sales_fk | payment | sales | RESTRICT`.

## Physical delete versus status changes

Changing a sale's `status` to `Inactive` is not a physical delete and does not
cascade to its detail or payment rows. Linked rows remain available as
history. The HOPE schema separately prevents reactivating a sale detail or
payment while its sale is inactive; reactivate the parent first when a child
must be restored.

Verify physical-delete behavior only on a disposable or approved development
database. In a rollback-only transaction, use a unique test sale and create
one linked detail row or payment row. For each child type:

1. Attempt to physically delete the parent sale; expect PostgreSQL SQLSTATE
   `23503` naming the corresponding constraint.
2. Confirm that both parent and child rows remain.
3. Change the sale's status to `Inactive`; confirm the linked row remains.
4. Attempt physical deletion again; expect the same foreign-key rejection.
5. Roll back the transaction and confirm all test fixtures are gone.

Do not run the test against production or any database whose data must be
retained. Do not equate this foreign-key restriction with a rule that forbids
soft-deleting sales with active children; the foreign keys govern physical
deletes, while status transitions are separate.

`npm run db:hope:verify:delete-checks` verifies customer/product delete and
restore behavior. It is not a Sales foreign-key verifier. The documentation
examples here are not executed by that command, and this docs-only PR does
not claim the Sales test matrix has been run.
