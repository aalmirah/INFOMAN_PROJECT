# S2-DBA-04: Customer and product delete checks

Migration `008_customer_product_delete_checks.sql` implements these rules in
PostgreSQL. It runs in its own transaction through `npm run db:hope:migrate`;
never edit an applied migration.

## Delete and restore decisions

| Record/action | Database decision | Reason / result |
|---|---|---|
| Customer with active `SALES` | Block soft delete | Keep transaction history; report the number of active sales. |
| Customer with only inactive sales or no sales | Allow soft delete | The sales remain linked and unchanged. |
| Product with active `SALESDETAIL` lines | Block soft delete | Preserve active transaction lines; report their count. |
| Product with active `PRICEHIST` only | Allow soft delete; do not cascade | Prices remain Active and unchanged. Restoring the product makes those prices visible again. This avoids reactivating prices that were independently made Inactive. |
| Restore an active child under an inactive parent | Block | Activate the customer/product/sale first; linked history must not be reparented or physically removed. |
| User changes Customer/Product status | Block | Only active Admin or Superadmin actors may soft-delete or restore. |
| Physical `DELETE` / `TRUNCATE` | Block | Use status changes; hard-delete guards already exist from migration 006. |

`SALES` activation requires an active customer and employee. `SALESDETAIL`
activation requires an active sale and product. `PRICEHIST` activation
requires an active product. `PAYMENT` activation requires an active sale.
The guards lock parent rows while checking them so concurrent activation
cannot race a parent soft delete.

The read-only `count_customer_children(custNo)` helper returns
`active_sales, delete_blocked`. `count_product_children(prodCode)` returns
`active_salesdetail_lines, active_price_history, delete_blocked`. Both
helpers are available only to Admin/Superadmin actor contexts. Call them on
the trusted server before showing a confirmation dialog; the status-update
triggers repeat the checks and are authoritative.

## Audit and UI behavior

Customer/Product status transitions set `stamp` to `DELETED <actor> ...` or
`RESTORED <actor> ...` and append old/new values and the actor to `audit_log`.
The actor is obtained from transaction-local `app.username` or
`app.actor_user_id`; otherwise the database session user is recorded.

The guide's User views may show a Delete button even though Users have no
status/stamp columns. The backend must hide or disable that action and refuse
it regardless of the UI; the database also rejects User status changes with
`PZ004`. The current fixture has active detail/payment rows under inactive
sale T-004. This migration deliberately preserves those existing fixture rows
and does not change totals; it prevents new activations/restores while a
parent is inactive.

## Backend error mapping

Map SQLSTATEs and stable message prefixes, not the full interpolated message.
Log the database error for diagnostics and show only a friendly message.

| SQLSTATE | Database message prefix / condition | Friendly UI message |
|---|---|---|
| `PZ001` | `CUSTOMER_DELETE_BLOCKED_ACTIVE_SALES` | “This customer has {count} active sales. Deactivate those sales before deleting the customer.” |
| `PZ001` | `PRODUCT_DELETE_BLOCKED_ACTIVE_SALESDETAIL` | “This product has {count} active sale lines. Deactivate those lines before deleting the product.” |
| `PZ002` | `CHILD_RESTORE_BLOCKED_INACTIVE_PARENT` | “Restore the linked parent record before restoring this history or transaction record.” |
| `PZ003` | Unknown customer/product code in a count helper | “The selected customer or product no longer exists. Refresh and try again.” |
| `PZ004` | Customer/Product status change by non-Admin/Superadmin | “You do not have permission to delete or restore this record.” |
| `42501` | Non-Admin/Superadmin calls a count helper | “You do not have permission to inspect delete checks.” |
| `P0001` | Physical delete trigger | “Records cannot be permanently deleted. Set the record to Inactive instead.” |

## Apply and verify

Run against the separate HOPE development database configured by `.env`:

```text
npm run db:hope:migrate
npm run db:hope:seed
npm run db:hope:verify
npm run db:hope:verify:delete-checks
```

The Task 04 verifier wraps all test data and status changes in one transaction
and rolls it back. It prints each rejected SQLSTATE and actual PostgreSQL
error message, then exits non-zero if an assertion fails.

Expected helper results on the supplied fixture:

```sql
SELECT * FROM public.count_customer_children('C-001');
-- active_sales = 1, delete_blocked = true

SELECT * FROM public.count_customer_children('C-004');
-- active_sales = 0, delete_blocked = false

SELECT * FROM public.count_product_children('P-001');
-- active_salesdetail_lines = 4, active_price_history = 2, delete_blocked = true
```

Expected verifier summary:

```text
PASS C-001 soft delete blocked with count: ... PZ001 ...
PASS P-001 soft delete blocked by active sale lines: ... PZ001 ...
PASS C-004 allowed delete records DELETED actor stamp and audit
PASS C-004 restore preserves links and records RESTORED actor
PASS product with prices can be deleted without cascading
PASS restoring product reveals its unchanged active price
PASS restoring price history while product is inactive rejected: ... PZ002 ...
PASS restoring sale line while T-004 is inactive rejected: ... PZ002 ...
PASS restoring payment while T-004 is inactive rejected: ... PZ002 ...
PASS User cannot delete customer even if UI exposes the action: ... PZ004 ...
PASS User cannot delete product even if UI exposes the action: ... PZ004 ...
PASS physical DELETE customer rejected: ... P0001 ...
PASS physical DELETE product rejected: ... P0001 ...
PASS active sales total after rollback: expected 884.50, got 884.50
PASS all verifier writes rolled back: C-004 inactive=1, test products=0
```

After verification, the following read-only query confirms the fixture totals
are unchanged:

```sql
SELECT COALESCE(SUM(sd.quantity * ph.unitprice), 0)::numeric(12, 2) AS active_sales_total
FROM public.sales s
JOIN public.salesdetail sd ON sd.transno = s.transno AND sd.status = 'Active'
LEFT JOIN LATERAL (
  SELECT p.unitprice
  FROM public.pricehist p
  WHERE p.prodcode = sd.prodcode AND p.status = 'Active'
    AND p.effdate <= s.salesdate
  ORDER BY p.effdate DESC
  LIMIT 1
) ph ON true
WHERE s.status = 'Active';
-- Expected: 884.50
```

## Development rollback

There is no down migration. For a disposable local HOPE database only, check
out the pre-merge HOPE-only revision and rebuild from that migration stream.
The prior HOPE-only revision is `0577180`; with `.env` pointing to the
disposable HOPE database and the configured local reset credentials, run:

```text
git switch --detach 0577180
npm.cmd run db:reset
npm.cmd run db:migrate
npm.cmd run db:seed
git switch feature/sprint2-dba-03-constraints
```

`db:reset` permanently drops the configured database and asks for its exact
name; never use it for a shared or hosted database. Correct a shared database
with a new forward migration instead.
