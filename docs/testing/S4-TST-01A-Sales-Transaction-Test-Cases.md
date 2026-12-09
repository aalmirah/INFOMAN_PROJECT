# S4-TST-01A — Sales Transaction Test Cases

## Execution context

- **Issue:** [#220 — Test cases: sales transaction and price-as-of-date](https://github.com/aalmirah/INFOMAN_PROJECT/issues/220)
- **Code baseline:** `origin/main` at `51514bb`
- **Prepared:** 2026-12-10
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the Sales UI workflows were exercised and expected outcomes appeared. Recorded as **Manual Pass (tester-reported)**; build, role/account fixtures, per-case steps, and sanitized evidence were not supplied for independent reproduction.
- **Test-data safety:** Use only synthetic QA sales, customers, employees, and products. Do not include real customer/employee data or credentials in evidence.

## Result definitions

- **Automated Pass:** The named assertion passed using mocked API/UI/database behavior or a migration-definition assertion.
- **Manual Pass (tester-reported):** Tester reports that expected UI behavior appeared; no independent evidence/build details were supplied.
- **Not Run:** No case-specific live result was supplied and no matching automated assertion exists.
- **Blocked:** A required QA environment, account, or live database setup is unavailable.

## Test cases

| ID | Preconditions and steps | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| SALE-001 | Open the Sales list as an authorized user. Start a new transaction, allow the transaction number reservation to complete, then cancel and reopen. | Transaction number is assigned by the server, read-only in the form, and not duplicated. Cancel releases the reservation; reopening for the same user reuses the active reservation. New allocations advance from the highest saved number. | **Automated Pass** — Sales UI and reservation API/migration suites cover reservation, cancellation, reuse, and allocation rules; reservation SQL is inspected, not run against live PostgreSQL. | **Manual Pass (tester-reported)** — no per-case evidence supplied. |
| SALE-002 | Open a new Sale and inspect searchable Customer and Employee choices; attempt to submit with no date, customer, or employee, and with invalid date or identifiers. | Dropdown options include active Customer/Employee records only. Required fields and malformed values are rejected in the UI/API without creating a transaction. | **Automated Pass** — Sales options API/UI and creation validation tests cover active-only choices, required fields, date/identifier validation, and no create on invalid submission. Uses mock data. | **Manual Pass (tester-reported)** — no build or sanitized evidence supplied. |
| SALE-003 | Create a transaction using active synthetic Customer and Employee values and a valid Sales Date. Attempt to forge a transaction number or actor fields in the request. | Save succeeds once; transaction number and actor are server-controlled; the returned transaction is present in the list. Duplicate submission does not create multiple transactions. | **Automated Pass** — Sales creation API/UI tests cover actor validation, auto-number reservation, successful submit, duplicate-submit protection, and list refresh. Database writes are mocked. | **Manual Pass (tester-reported)** — no case-level evidence supplied. |
| SALE-004 | Edit an existing active transaction's Sales Date, Customer, and Employee. Attempt invalid date, inactive references, extra/system-managed fields, and a mismatched transaction number. | Only editable header fields change. Route transaction number and verified actor are preserved; invalid or inactive references are rejected without mutation. | **Automated Pass** — Sales Header API/UI tests cover editable fields, read-only transaction number, invalid inputs, active relationships, actor forwarding, and server rejection paths. | **Manual Pass (tester-reported)** — no case-level evidence supplied. |
| SALE-005 | On an active transaction, add a product/quantity line, edit its quantity, and soft-delete it after confirmation. Try invalid, negative, over-precision, and excessive quantities; cancel deletion once. | Valid add/edit changes the selected line and recalculates totals. Invalid quantities are rejected. Confirmed delete marks the line inactive; cancel changes nothing. Related price-as-of-date expectations are in the separate companion report. | **Automated Pass** — Sales Detail API/UI tests cover add/edit/delete, quantity validation, confirmation, refreshed rows and totals, rights, and state errors using mocks. | **Manual Pass (tester-reported)** — no case-specific evidence supplied. |
| SALE-006 | Attempt direct API header/detail actions without the corresponding Sales/action rights or from a cross-origin request. Try deleting a header with active detail/payment children. | Each action requires its right and same-origin request. Unauthorized mutations do not reach the mutation RPC. A header with protected active children cannot be deleted; user receives a safe error. | **Automated Pass (partial)** — API suites cover rights, origin checks, and safe child-protection error mapping. The live database trigger/child rows were not exercised. | **Manual Pass (tester-reported)** — live role/API/database evidence not supplied. |
| SALE-007 | As Admin/Superadmin, inspect active and inactive transactions and line items; as a regular User, inspect permitted active records. | Admin/Superadmin see status/stamp and permitted restore controls. User views remain active-only and omit administrative fields. | **Automated Pass** — Sales list/detail API/UI tests cover role-specific fields, filters, and action visibility using fixtures. | **Manual Pass (tester-reported)** — no role fixture or evidence supplied. |

## Automated execution record

Command run against `origin/main` commit `51514bb`:

```powershell
node --test tests\sales-header-api.test.mjs tests\sales-list-api.test.mjs tests\sales-list-ui.test.mjs tests\sales-details-api.test.mjs tests\sales-details-ui.test.mjs tests\sales-transno-reservation.test.mjs
```

**Result: Pass — 71 tests passed, 0 failed.**

The API/UI suites use mock authorization, responses, and database/RPC behavior. Migration assertions inspect SQL definitions; they are not live database execution. This run does not independently verify production/QA data persistence, PostgreSQL triggers, or RLS.

## Findings and follow-up

- No application defect was reported by the tester for the observed UI workflows.
- The manual UI outcome is **tester-reported**; no build identifier, role fixture, per-case steps, or sanitized evidence was supplied.
- Verify auto-number reservation, active Customer/Employee choices, header validation, line add/edit/delete, child-delete restrictions, and audit stamps against the approved QA build and isolated database before claiming live integration sign-off.
- Historical unit-price selection per Sales Date is documented and tested separately in the companion price-as-of-date report.
