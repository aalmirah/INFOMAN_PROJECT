# S2-TST-04 — Per-Right Customer, Product, and Price Permission Tests

## Test execution context

- **Issue:** [#89 — Per-right permission tests for customer and product](https://github.com/aalmirah/INFOMAN_PROJECT/issues/89)
- **Prepared:** 2026-12-06
- **Code baseline:** `origin/main` at `caf0a29`
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that UI controls and developer behavior
  matched expectations. This is a tester-reported result, not independently
  reproduced here; no account, build, case-level outcome, or sanitized evidence
  was supplied.
- **Test-data safety:** Use only approved synthetic/QA accounts and records.
  Never include credentials, cookies, tokens, or real customer data in this
  document or evidence.

## Result definitions

- **Pass (automated):** Existing automated test passed. The current suites use
  mocked auth/database responses and do not replace live QA validation.
- **Reported Pass:** Tester reports expected behavior, without enough details
  to reproduce each case independently.
- **Not Run:** No case-specific live result was supplied and no matching
  automated assertion exists.
- **Blocked:** A required account, right assignment, deployed build, or QA
  environment is unavailable.

## Rights and protected operations

The application supports both dotted DEV07 codes and the legacy database
catalogue codes below. Test one action right at a time; a right for one action
must not grant a different action.

| Action | Dotted right code | Legacy catalogue code | UI control | Protected server operation |
| --- | --- | --- | --- | --- |
| View Customer module | `customers.view` | No legacy mapping | Customer list | `GET /api/customers` (also requires Customer module access) |
| Add Customer | `customers.add` | `CUSTOMER_ADD` | Add Customer | `POST /api/customers` |
| Edit Customer | `customers.edit` | `CUSTOMER_EDIT` | Edit row | `PATCH /api/customers` with `action: "edit"` |
| Delete/restore Customer | `customers.delete` | `CUSTOMER_DELETE` | Delete / Restore row | `PATCH /api/customers` with `action: "delete"` or `"restore"` |
| Add Product | `products.add` | `PRODUCT_ADD` | Add Product | `POST /api/products` |
| Edit Product | `products.edit` | `PRODUCT_EDIT` | Edit row | `PATCH /api/products` with `action: "edit"` |
| Delete/restore Product | `products.delete` | `PRODUCT_DELETE` | Delete / Restore row | `PATCH /api/products` with `action: "delete"` or `"restore"` |
| Add Price | `products.price_add` | `PRICE_ADD` | Add Price | `POST /api/products/{prodcode}/prices` |
| Edit Price | `products.price_edit` | `PRICE_EDIT` | Edit price row | `PATCH /api/products/{prodcode}/prices` |
| Delete/restore Price | `products.price_delete` | `PRICE_DELETE` | Delete / Restore price row | `DELETE` or `PATCH` with `action: "restore"` on `/api/products/{prodcode}/prices` |

Restore uses the corresponding Delete right and is restricted to Admin and
Superadmin roles. Superadmins receive every active catalogued right, so a
Superadmin is not a suitable account for proving denial by revoking one
individual grant. Use a User or Admin test account with controlled rights.

The currently mapped catalogue has no `products.view` right. Product module
access for regular Users is based on having at least one active Product-module
right. Confirm with the product owner whether a true view-only Product
permission is expected; do not describe an action right as view-only.

## Test procedure

For each action row in the permission matrix:

1. Use an approved test account and a safe synthetic record. Assign only the
   right under test; leave the other action rights for that module unassigned.
2. Refresh/re-authenticate as needed. Verify only the matching button/action
   is available. If the corresponding right is absent, its control should be
   hidden or disabled.
3. With the right absent, call the documented endpoint directly using the
   test account's authenticated browser session. Expect HTTP 403 (or the
   documented role-specific denial) and verify no mutation RPC, row change,
   stamp, or audit event occurred.
4. Grant the one right and repeat. Expect the matching action to succeed and
   unrelated mutations to remain denied.
5. Record role, exact right assignment, tested build, response/result, and
   sanitized evidence. Do not copy session cookies into reports or Git.

## Per-right matrix

| ID | Right under test | Right absent: expected behavior | Right present: expected behavior | Existing automated evidence | Manual account result |
| --- | --- | --- | --- | --- | --- |
| PERM-CUS-ADD | `customers.add` / `CUSTOMER_ADD` | Add control hidden/disabled; direct POST denied; no database/RPC mutation. | Add control is available and only customer creation is permitted. | API denial and positive single-right flow covered by `customer-list-api.test.mjs`. Customer UI suite tests with all actions enabled, not restricted visibility. | Reported Pass; independent case evidence not supplied. |
| PERM-CUS-EDIT | `customers.edit` / `CUSTOMER_EDIT` | Edit control hidden/disabled; direct edit PATCH denied; row unchanged. | Edit control is available and only customer edit is permitted. | Positive exact-right edit exists in `customer-list-api.test.mjs`; no explicit missing-edit denial assertion found. Customer UI suite has no restricted-right case. | Reported Pass; independent case evidence not supplied. |
| PERM-CUS-DELETE | `customers.delete` / `CUSTOMER_DELETE` | Delete/Restore controls hidden/disabled; direct delete/restore PATCH denied; row unchanged. | Delete/Restore available subject to role and record state; Add/Edit remain governed by their own rights. | Missing-right delete and User restore denial covered in `customer-list-api.test.mjs`. No customer UI restricted-right assertion. | Reported Pass; independent case evidence not supplied. |
| PERM-PROD-ADD | `products.add` / `PRODUCT_ADD` | Add control hidden/disabled; direct POST denied; no mutation RPC. | Add control is available; product add succeeds; Edit/Delete remain separately controlled. | Missing-right direct denial in `product-list-api.test.mjs`; UI checks Add/Edit hidden together when both rights are false, not isolated single-right behavior. | Reported Pass; independent case evidence not supplied. |
| PERM-PROD-EDIT | `products.edit` / `PRODUCT_EDIT` | Edit control hidden/disabled; direct edit PATCH denied; product unchanged. | Edit is permitted; Add/Delete remain separately controlled. | Missing-right direct denial in `product-list-api.test.mjs`; same combined UI visibility limitation. | Reported Pass; independent case evidence not supplied. |
| PERM-PROD-DELETE | `products.delete` / `PRODUCT_DELETE` | Delete/Restore controls hidden/disabled; direct delete/restore PATCH denied; no mutation RPC. | Delete/Restore permitted subject to role/state; Add/Edit remain separately controlled. | Missing-right delete and role/state checks covered in `product-list-api.test.mjs`. No per-right UI denial assertion. | Reported Pass; independent case evidence not supplied. |
| PERM-PRICE-ADD | `products.price_add` / `PRICE_ADD` | Add Price control hidden/disabled; direct POST denied; no mutation RPC. | Add Price permitted; Edit/Delete remain denied unless separately granted. | Missing-right direct denial covered in `price-history-api.test.mjs`. UI test hides all price actions when all rights are false; it does not isolate only Add. | Reported Pass; independent case evidence not supplied. |
| PERM-PRICE-EDIT | `products.price_edit` / `PRICE_EDIT` | Edit Price controls hidden/disabled; direct edit PATCH denied; no mutation RPC. | Price edit permitted; Add/Delete remain denied unless separately granted. | Missing-right direct denial covered in `price-history-api.test.mjs`. UI test does not isolate only Edit. | Reported Pass; independent case evidence not supplied. |
| PERM-PRICE-DELETE | `products.price_delete` / `PRICE_DELETE` | Delete/Restore controls hidden/disabled; direct DELETE and restore PATCH denied; no mutation RPC. | Delete permitted; Admin/Superadmin can restore; regular User restore remains denied. | Missing-right delete/restore and User restore denial covered in `price-history-api.test.mjs`. UI test does not isolate only Delete. | Reported Pass; independent case evidence not supplied. |

## Cross-right isolation cases

Execute these cases in addition to the matrix rows; a generic UI pass does not
prove that rights are independent.

| ID | Setup and steps | Expected result | Status |
| --- | --- | --- | --- |
| PERM-ISO-01 | Grant only `customers.add`; try Edit and Delete directly, then repeat with only `customers.edit` and only `customers.delete`. | Only the matching mutation succeeds; every other customer mutation is denied with no state/audit change. | Not Run — no live restricted-right evidence; explicit API denial for customer Edit is missing from existing tests. |
| PERM-ISO-02 | Grant only `products.add`, then only `products.edit`, then only `products.delete`; attempt all three product mutations for each setup. | Only the action whose right is granted succeeds; unrelated action endpoints return denial and do not call the mutation RPC. | Not Run live — API tests cover missing rights, but do not exhaustively assert every cross-right pair. |
| PERM-ISO-03 | Grant each price right individually and attempt Add, Edit, Delete, and Restore as a restricted User and as Admin. | Only the granted price mutation succeeds; restore specifically requires `PRICE_DELETE` and an Admin/Superadmin role. | Not Run live — automated tests cover denial without rights and role restrictions, but not every individual-right cross-pair. |
| PERM-UI-01 | For each Customer/Product/Price right, load the UI with exactly that permission enabled, then with it removed. | Only the matching control is visible/enabled; all unrelated controls stay hidden/disabled. | Not Run — existing UI tests use all Customer rights enabled, combine Product Add/Edit denial, and disable all Price rights together. |

## Automated execution record

Command run against `origin/main` commit `caf0a29`:

```powershell
node --test tests\customer-list-api.test.mjs tests\customer-list-ui.test.mjs tests\product-list-api.test.mjs tests\product-list-ui.test.mjs tests\price-history-api.test.mjs tests\price-history-ui.test.mjs tests\rights-authorization.test.mjs
```

**Result: Pass — 69 tests passed, 0 failed.**

The suites exercise mocked authorization/database responses, including
API-denial paths, authorized mutations, UI rendering, and rights-code mapping.
They do not log in to real restricted-right QA accounts or prove live Supabase
RLS/database mutation behavior. The issue's live account checks therefore
remain **Reported Pass** only where described by the tester, otherwise **Not
Run**.

## Coverage gaps and follow-up

- Add an explicit customer Edit API denial test with `CUSTOMER_EDIT` absent and
  assert no RPC/data change.
- Add customer UI tests that independently remove Add, Edit, and Delete rights.
- Split Product and Price History UI denial tests into one-right-at-a-time
  cases, including Delete and Restore role behavior.
- Run all nine action rights against approved restricted User/Admin QA accounts
  using direct endpoint requests; verify rejected calls leave rows, audit
  stamps, and logs unchanged.
- Confirm whether Product needs a distinct read-only right. Record live build,
  role/right fixture, actual response/state, and sanitized evidence before
  changing any **Not Run** status to Pass.
