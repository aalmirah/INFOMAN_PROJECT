# S4-TST-02 — Payment Test Cases

## Execution context

- **Issue:** [#221 — Payment and balance tests](https://github.com/aalmirah/INFOMAN_PROJECT/issues/221)
- **Scope request:** Payment recording only. Balance verification is excluded from this report.
- **Code baseline:** `origin/main` at `9b65139`
- **Prepared:** 2026-12-10
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the Payment UI and expected behavior worked. Recorded as **Manual Pass (tester-reported)**; no build, account fixtures, per-case steps, or sanitized evidence was supplied for independent reproduction.
- **Data safety:** Use synthetic Sales, OR Numbers, and payment amounts only. Do not include real customer/employee data, credentials, cookies, or tokens in evidence.

## Result definitions

- **Automated Pass:** The named assertion passed using mocked API/UI/database behavior or a migration-definition assertion.
- **Manual Pass (tester-reported):** Tester reports expected UI behavior; no independent evidence/build details were supplied.
- **Not Run:** No live case-specific result was supplied and no matching live database or browser evidence exists.

## Test cases

| ID | Preconditions and steps | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| PAY-001 | Open an active Sales transaction and inspect the Payments dialog as an Admin/Superadmin and a regular User. | Admin/Superadmin can open payment controls and inspect active/inactive payment rows, Status, and Stamp as permitted. Regular Users see active payments only and no Status, Stamp, or mutation controls. | **Automated Pass** — API/UI suites cover role-specific list projections and the separate Add Payment dialog. Uses mocked responses. | **Manual Pass (tester-reported)** — no role fixture or evidence supplied. |
| PAY-002 | Open Add Payment. Submit an empty form and valid-looking values for OR No., Payment Date, and Amount. | Required fields prevent submission. The form returns to the Payments view after a valid save and refreshes the payment list. | **Automated Pass** — API/UI suites cover required exact fields, POST payload shape, successful add, and list refresh using mocked network behavior. | **Manual Pass (tester-reported)** — no case-level evidence supplied. |
| PAY-003 | Test OR No. values that are too short/long, missing, duplicate, or already active for another transaction/payment. | OR No. follows the allowed format/length. A duplicate active receipt is rejected with a conflict and no extra payment is created. | **Automated Pass (partial)** — API tests cover short/overlong OR No., duplicate `23505`, missing Sales, and inactive Sales. Live duplicate database enforcement was not run. | **Manual Pass (tester-reported)** — no live database evidence supplied. |
| PAY-004 | Submit missing, invalid, impossible, or non-ISO Payment Dates. | Missing/malformed/impossible dates are rejected before mutation. Only a valid `YYYY-MM-DD` date is accepted. | **Automated Pass** — API validation test covers missing fields and invalid leap/calendar dates. Uses mocked RPC behavior. | **Manual Pass (tester-reported)** — no case-level evidence supplied. |
| PAY-005 | Submit zero, negative, missing, non-numeric, more than two decimal places, and over-limit amounts. Submit valid amounts including cents and no extra fields/forged actor fields. | Zero/negative and invalid precision/limit values are rejected. Valid positive amounts using the supported numeric precision are accepted once. Client-supplied actor, route, or extra fields are rejected/ignored. | **Automated Pass (partial)** — API tests cover numeric precision/limits and exact-field/client-actor rejection; zero/negative values should be explicitly checked by QA because the existing suite primarily checks one, null, malformed, precision, and limit cases. | **Manual Pass (tester-reported)** — no exact test values or evidence supplied. |
| PAY-006 | As an authorized Admin/Superadmin, add, soft-delete, and restore a payment. Cancel delete once if available. Attempt mutations as a regular User and from a cross-origin request. | Valid add/delete/restore operations use the route transaction and verified actor. Restore is Admin/Superadmin-only. User and cross-origin mutation requests are denied. No mutation occurs after cancel or denial. | **Automated Pass** — API/UI suites cover add payload, soft delete/restore state, User restore restriction, same-origin request checks, and actor forwarding using mocks. Live database mutation/audit persistence was not run. | **Manual Pass (tester-reported)** — no role fixture or evidence supplied. |
| PAY-007 | Request payment status filters as Admin and User. Try `active`, `inactive`, `all`, and an unknown filter. | Admin can select supported status filters. Regular User cannot request inactive records. Unknown filters are rejected safely. | **Automated Pass** — API tests cover active/inactive/all filtering and deny User inactive list requests. | **Manual Pass (tester-reported)** — no live role evidence supplied. |
| PAY-008 | Attempt a payment against a missing or inactive Sales transaction, and when the payment mutation RPC is unavailable. | Missing/inactive Sales and unavailable RPC return explicit safe errors. No payment or audit state is reported as successfully saved. | **Automated Pass** — API tests cover missing/inactive Sales, unavailable RPC/migration, and safe error responses. Database integration was mocked. | **Manual Pass (tester-reported)** — no live database evidence supplied. |

## Explicitly out of scope

This report does **not** include:

- Transaction balance calculation.
- Customer balance calculation.
- Balance update after payment or soft delete.
- Customer-level balance reconciliation.

Those balance checks belong to the balance portion of issue #221 and should be completed separately.

## Automated execution record

Command run against `origin/main` commit `9b65139`:

```powershell
node --test tests\payment-recording-api.test.mjs tests\sales-payments-dialog-ui.test.mjs
```

**Result: Pass — 18 tests passed, 0 failed.**

The suites use mocked API/RPC/database behavior and inspect migration source. They do not prove live PostgreSQL unique constraints, soft-delete/audit persistence, real account rights, or actual database state.

## Findings and follow-up

- No application defect was reported for the observed Payment UI.
- The manual UI result is **Manual Pass (tester-reported)**, not independently reproduced on a named build.
- Live QA account, direct API, duplicate-receipt, and database/audit verification remain **Not Run**.
- Exercise zero/negative values explicitly in the approved QA database and UI because zero/negative handling needs case-specific live evidence.
- Verify no duplicate receipt or mutation succeeds under a real database constraint and that soft delete/restore writes the expected stamp/audit state.
