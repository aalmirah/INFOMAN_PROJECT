# S2-TST-02 — Product and Price History Test Cases

## Test execution context

- **Issue:** [#87 — Test cases: product and price history](https://github.com/aalmirah/INFOMAN_PROJECT/issues/87)
- **Prepared:** 2026-12-03
- **Build/commit tested:** Not provided
- **Environment/browser:** Not provided
- **Test data:** Use synthetic products and prices in an isolated QA database.
  Do not use production or real customer data.
- **Tester report:** Tester says the UI displays the expected content and
  developer work is functioning. This is recorded as a tester-reported result;
  no build, specific steps, or sanitized evidence were supplied for independent
  verification.

## Result definitions

- **Pass:** Executed on a named build/environment and expected behavior
  observed.
- **Fail:** Executed and actual behavior differed from expected.
- **Blocked:** Cannot execute because the feature or prerequisite is not
  available in the tested build/environment.
- **Not Run:** Test is defined but was not executed or no case-specific result
  was supplied.
- **Reported Pass:** Tester reports success, but execution details/evidence are
  unavailable in this record.

## Implementation notes and test prerequisites

The task branch is based on `main` at `b06e855`, which does not yet include the
Product application. Product list, search/filter, create/edit, and soft
delete/restore implementations are present on the separate developer branch
`feature/S2-DEV-06-product-soft-delete-restore` at `d138eb1`. The inspected
branch has product list/API tests, but no implemented price-history dialog or
price-history mutation API; price-history workflows shown in the wireframes
therefore remain **Blocked** on that branch. If a newer build containing those
workflows was used for the tester-reported check, add its build/commit and
case-specific evidence before marking these cases Pass.

The inspected `database/schema.sql` defines:

- Product code as required, unique, and at most six characters; description
  has a 30-character limit; allowed units are `pc`, `ea`, `mtr`, `pkg`, and
  `ltr`.
- Price history with required `effdate`, a product foreign key, positive
  `unitprice` (`DECIMAL(10,2)`), and one row per product/effective-date pair.
- Soft-delete support for records; do not hard-delete test data.

The product API on the developer branch orders price-history rows by
`effdate` descending to calculate the displayed price. The inspected code does
not visibly filter out future effective dates or soft-deleted price-history
rows when making that selection. The expected business rule must be confirmed:
for an "as of today" current price, should it be the active row with the latest
effective date on or before today? Test the confirmed rule, including future
and deleted records; do not treat the current selection behavior as verified
by source inspection alone.

All data-changing cases below must use unique synthetic records in an isolated
QA database. Never run the destructive `database/schema.sql` against a shared
or production database.

## Product Catalog test cases

| ID | Scenario and steps | Expected result | Status |
| --- | --- | --- | --- |
| PROD-001 | Add a product with a new six-character code, description, and valid unit; save and reload the catalog. | Product is created once and the submitted values persist. | Not Run — no case-specific result/build supplied. |
| PROD-002 | Submit with an empty product code, then with a code longer than six characters. | Save is blocked with a clear validation message; no record is created. | Not Run — no case-specific result/build supplied. |
| PROD-003 | Submit a description longer than 30 characters and an unsupported unit. | Invalid values are rejected; no invalid product is stored. Valid units are limited to `pc`, `ea`, `mtr`, `pkg`, or `ltr`. | Not Run — no case-specific result/build supplied. |
| PROD-004 | Add a product using a code that already exists. | Duplicate is rejected; the existing product remains unchanged and is not duplicated. | Not Run — no case-specific result/build supplied. |
| PROD-005 | Edit an existing active product's description and unit; attempt to change its code. | Allowed fields persist; product code remains unchanged/read-only and no second record is created. | Not Run — no case-specific result/build supplied. |
| PROD-006 | Open Edit, change values, cancel, then reload the product. | Unsaved changes are discarded; stored values remain unchanged. | Not Run — no case-specific result/build supplied. |
| PROD-007 | Search by exact and partial product code and description, vary letter casing, then search for a non-match. | Matching products appear; a non-match displays a clear empty state. | Not Run — no case-specific result/build supplied. |
| PROD-008 | As an Admin, select Active, Inactive, and All filters; combine a status with search. | Each view and combined result matches the seeded QA records and displayed counts. | Not Run — no case-specific result/build supplied. |
| PROD-009 | Sign in as a regular User and request inactive/all products or admin-only status information. | User is limited to active products; unauthorized filters/data are denied and admin-only columns/actions are not exposed. | Not Run — no case-specific result/build supplied. |
| PROD-010 | Load products with no price record and then with a price record. | No-price products show the documented empty-price state; priced products show the correct formatted amount. | Not Run — no case-specific result/build supplied. |

## Price History test cases

| ID | Scenario and steps | Expected result | Status |
| --- | --- | --- | --- |
| PRICE-001 | Open price history for a product with multiple QA price rows. | Dialog identifies the selected product and lists only its price rows with effective date, unit price, status, and available actions. | Blocked — price-history dialog is not implemented on the inspected developer branch. |
| PRICE-002 | Add a price with a valid effective date and positive amount; save and reopen the history. | Row is saved once and displayed with the submitted date and amount. | Blocked — price-history mutation UI/API not present on inspected branch. |
| PRICE-003 | Submit with missing/invalid effective date, zero/negative price, or non-numeric price. | Invalid values are rejected with a clear validation message; no invalid history row is saved. | Blocked — price-history mutation UI/API not present on inspected branch. |
| PRICE-004 | Add another price for the same product and effective date; then add a price for a different product on that date. | Duplicate product/date pair is rejected; the same date for another product is allowed. Existing history remains unchanged after rejection. | Blocked — price-history mutation UI/API not present on inspected branch. |
| PRICE-005 | Edit a price amount/date; also test changing the date to one already used by that product. | Valid edits update the selected row only; duplicate effective dates for the same product are rejected without data loss. | Blocked — price-history edit UI/API not present on inspected branch. |
| PRICE-006 | Delete a price row and confirm; repeat and cancel the delete confirmation. | Confirmed deletion follows the approved soft-delete behavior and updates history; cancel leaves the row unchanged. | Blocked — price-history delete UI/API not present on inspected branch. |
| PRICE-007 | Seed a product with multiple price rows at distinct effective dates and compare the catalog current price with the approved rule. | Displayed price is the record with the latest eligible effective date; earlier rows remain in history and do not replace the current price. | Not Run — pricing boundary rule and case-specific result/build need confirmation. |
| PRICE-008 | Seed a future-effective row and a soft-deleted latest row; compare current price before/after the future date and after deletion. | Current price follows the agreed as-of-date rule and excludes inactive rows if that is the approved policy. Confirm this rule before recording Pass. | Not Run — expected treatment of future/inactive rows must be agreed; inspected API does not visibly filter these rows. |

## Execution summary

| Check | Result | Notes |
| --- | --- | --- |
| Tester visual/UI check | Reported Pass | Tester reports expected UI content appears and developer work functions; build, steps, and evidence were not provided. |
| Product Catalog workflows | Not Run | Defined above; no case-by-case execution results were provided in this task. |
| Price History workflows | Blocked on inspected developer branch | Wireframes exist, but no price-history dialog or mutation API was found on the inspected branch. |
| Current-price effective-date boundary | Not Run | Confirm treatment of future-effective and soft-deleted rows before final acceptance. |

Do not treat a general UI report or source inspection as a pass for individual
CRUD/pricing cases. Update each result with the build, role, environment,
actual observation, and sanitized evidence after execution.
