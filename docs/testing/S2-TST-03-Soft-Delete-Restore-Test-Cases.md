# S2-TST-03 — Soft Delete and Restore Test Cases

## Test execution context

- **Issue:** [#88 — Soft delete/restore tests, incl. delete blocked by active children](https://github.com/aalmirah/INFOMAN_PROJECT/issues/88)
- **Prepared:** 2026-12-03
- **Implementation source reviewed:** Customer branch `fad11e9`; Product
  branch `d138eb1`
- **QA build/database:** Not provided
- **Test data:** Use synthetic customers, products, and child records in an
  isolated QA database. Do not use production or real customer data.
- **Tester report:** Tester reports the expected UI behavior works. No build,
  specific case results, or sanitized evidence were supplied; this is recorded
  separately from automated and database verification.

## Result definitions

- **Pass:** The specific behavior passed on the named build/environment.
- **Fail:** The specific behavior was executed and did not match expected.
- **Not Run:** The case has not been executed against the required environment.
- **Blocked:** Required feature, test data, or QA environment is unavailable.
- **Reported Pass:** Tester reports success, but execution details/evidence are
  unavailable in this record.

## Implementation and policy notes

The task branch is based on `main` at `b06e855`, which predates the Sprint 2
customer/product implementations. The reviewed implementation branches contain
the soft-delete APIs and UI. Customer/product API tests exercise these handlers
with mocked data; they do not prove that the deployed PostgreSQL triggers,
`audit_log`, or RLS behave correctly.

The reviewed SQL schema documents soft delete only: hard `DELETE` and
`TRUNCATE` are blocked, and state changes should write `DELETE` or `RESTORE`
stamps and append corresponding audit rows.

- **Customer dependency policy:** When a customer is soft-deleted, the SQL
  trigger counts active `sales` rows for that customer and rejects the update
  if any exist. It ignores already soft-deleted sales rows.
- **Product dependency policy:** The reviewed Product migration's trigger
  explicitly sets the active-child count to zero for `product`. Therefore,
  current code does not block a product soft delete because of active
  `salesdetail` rows; the operation should preserve those child rows. Confirm
  this is the intended business rule. If Product deletion is also supposed to
  be blocked by active children, treat that as a policy discrepancy to resolve,
  not as a verified pass.

## Customer test cases

Run database-dependent tests only in isolated QA. Capture the customer state,
child state, actor, resulting stamp, relevant audit entry, and sanitized
evidence for each execution.

| ID | Scenario and steps | Expected result | Status |
| --- | --- | --- | --- |
| CUST-SD-01 | As an Admin with `customers.delete`, soft-delete a customer with no active sales; inspect active/inactive lists, `stamp`, and audit log. | Customer remains stored, changes to Inactive, is absent from active results, and has a `DELETE` stamp and audit entry for the authenticated actor. | API mock tests pass; DB/audit integration Not Run; UI Reported Pass by tester. |
| CUST-SD-02 | Attempt to soft-delete a customer that has at least one active sale. | Delete is blocked; customer and sale remain unchanged, no successful DELETE audit event is recorded, and the UI presents a safe error. | Not Run — requires QA database; source trigger is intended to block. |
| CUST-SD-03 | Soft-delete a customer whose related sales are all already inactive. | Because there are no active child rows, customer soft delete succeeds; inactive child rows remain unchanged. | Not Run — requires QA database. |
| CUST-SD-04 | As an Admin, restore an inactive customer; then repeat as a Superadmin. | Each permitted role restores the existing row to Active, records a `RESTORE` stamp/audit event, and returns it to active results. | API mock tests pass for Admin/Superadmin; DB/audit integration Not Run; UI Reported Pass by tester. |
| CUST-SD-05 | As a regular User, attempt Restore, including a request when a delete right is present. | Restore is denied; customer status, stamp, and audit history remain unchanged. | API mock authorization test passes; live UI/API Not Run. |
| CUST-SD-06 | Try deleting an already inactive customer, restoring an already active customer, and submitting an unsupported hard-delete action. | Invalid state/action is rejected without changing the row or creating a misleading success audit event. | API mock tests cover wrong-state and unsupported actions; DB integration Not Run. |
| CUST-SD-07 | Open the delete confirmation and cancel. | Customer stays Active; no mutation or audit event occurs. | Not Run — tester's general UI report does not include case-specific evidence. |

## Product test cases

| ID | Scenario and steps | Expected result | Status |
| --- | --- | --- | --- |
| PROD-SD-01 | As an authorized Admin, soft-delete an active product; inspect Active/Inactive/All views, `stamp`, and audit log. | Product remains stored and changes to Inactive; Admin can find it in Inactive/All, with a `DELETE` stamp and actor audit entry. | API mock tests pass for state/actor; DB/audit integration Not Run; UI Reported Pass by tester. |
| PROD-SD-02 | Soft-delete a product referenced by active `salesdetail` rows and price history; inspect child records. | Per the reviewed Product migration, soft delete is allowed; sales details and price history remain intact. Confirm policy with the product owner before treating this as acceptance. | Not Run — API test mocks child rows; no live DB test. Policy clarification required if product deletion should be blocked. |
| PROD-SD-03 | As an Admin and then Superadmin, restore an inactive product. | Product returns to Active with a `RESTORE` stamp and audit entry; associated rows remain intact. | API mock tests pass for role/state behavior; DB/audit integration Not Run; UI Reported Pass by tester. |
| PROD-SD-04 | As a regular User, attempt Restore or Delete without the required right. | Request is denied and product state, child rows, stamp, and audit history do not change. | API mock authorization tests pass; live UI/API Not Run. |
| PROD-SD-05 | Attempt a second delete on an inactive product and a restore on an active product; submit an unsupported or hard-delete action. | Wrong-state/unsupported operations are rejected with no state or history changes. | API mock tests pass for wrong-state and invalid action handling; DB integration Not Run. |
| PROD-SD-06 | Open product delete confirmation and cancel; then confirm delete in a separate run. | Cancel leaves product unchanged. Confirm changes only its soft-delete state; it does not physically delete the product or its children. | Not Run — tester's general UI report does not include case-specific evidence. |

## Automated and manual execution summary

| Check | Result | Notes |
| --- | --- | --- |
| Customer and Product API tests | Pass | `node --test tests\\customer-list-api.test.mjs tests\\product-list-api.test.mjs` — 41 passed, 0 failed on Product implementation commit `d138eb1`. These tests use mocked database/RPC behavior. |
| Customer and Product UI automated tests | Blocked | The UI test files could not load because `jsdom` is not installed in the available `node_modules`. |
| Tester UI check | Reported Pass | Tester reports expected UI behavior works; no case-by-case steps, build, or evidence supplied. |
| PostgreSQL active-child trigger and audit-log integration | Not Run | No isolated QA database execution/evidence was supplied. API mocks do not validate database triggers or persisted audit rows. |

The case-level API test passes are not database integration passes. Re-run the
child-dependency and audit assertions against the deployed QA schema, confirm
the Product active-child policy, and attach sanitized evidence before marking
the full issue verified.
