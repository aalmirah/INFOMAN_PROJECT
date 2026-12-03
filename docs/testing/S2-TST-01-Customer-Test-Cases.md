# S2-TST-01 — Customer Module Test Cases

## Test execution context

- **Issue:** [#86 — Test cases: customer module](https://github.com/aalmirah/INFOMAN_PROJECT/issues/86)
- **Prepared:** 2026-12-03
- **Build/commit:** Not recorded
- **Environment/browser:** Not recorded
- **Test data:** Use synthetic customers in an isolated QA environment. Do not use
  production or real customer data.
- **Tester-reported UI status:** Pass, per tester; no build, test steps, or
  screenshots were supplied, so this is not independently verified here.

## Result definitions

- **Pass:** The steps were executed on the named build/environment and the
  expected result was observed.
- **Fail:** The steps were executed and actual behavior differed from expected.
- **Blocked:** The test cannot be executed because a feature, environment, role,
  or test data prerequisite is unavailable.
- **Not Run:** The test is defined but has not been executed.
- **Reported Pass:** The tester reports success, but execution evidence is not
  available in this record.

## Scope and implementation status

The cases cover the issue's requested create, edit, search, filter, validation,
and Admin/User visibility scenarios. The task branch is based on `main` at
`b06e855`, which does not yet contain the customer application route. The
previously inspected UI branch, `feature/S2-UIX-03-hifi-mockups-handoff` at
`8a82b92`, contains `app/customers/page.tsx`, but it renders the shared
module-permission landing page; that page states that module operations are
not implemented. No customer CRUD API route or CRUD UI was found on that
branch. Thus, CRUD, search, filtering, and row-visibility cases are **Blocked**
until the feature is delivered in a QA environment. This is an implementation
prerequisite, not a confirmed customer-module defect.

In the schema inspected on `8a82b92`, `custno` is a required `VARCHAR(5)`
primary key and `payterm` is limited to `COD`, `30D`, or `45D`. The schema
allows `custname` and `address` to be null, while the issue asks to verify
required fields. Confirm which fields the UI requires before treating
missing-name/address behavior as a failure. The inspected schema also adds
soft-delete support; use soft deletion rather than hard deletion in QA. Never
run the destructive `database/schema.sql` against a shared or production
database.

## Test cases

Run all data-changing cases only against an isolated, resettable QA database
with synthetic records. Record the build, role, environment, actual result, and
sanitized evidence when executing each case.

### Access and page rendering

| ID | Scenario and steps | Expected result | Status |
| --- | --- | --- | --- |
| CUST-001 | Sign in as an active user with an active Customer module permission; open `/customers`. | Customer module page opens and shows only functionality permitted for that role. | Not Run — automated route coverage exists on `8a82b92` in `tests/module-pages.test.mjs`; live UI run not recorded. |
| CUST-002 | Open `/customers` without a session. | User is redirected to login; customer data is not rendered. | Not Run — live session test not recorded. |
| CUST-003 | Sign in as a user without Customer module permission; open `/customers` directly. | Access is denied and no customer data is exposed. | Not Run — automated route coverage exists on `8a82b92` in `tests/module-pages.test.mjs`; live UI run not recorded. |

### Create and validation

| ID | Scenario and steps | Expected result | Status |
| --- | --- | --- | --- |
| CUST-004 | Add a synthetic customer with a unique five-character `custno`, valid name/address, and `payterm` of `30D`; save and reload/search the record. | Save succeeds once; submitted values persist and the record is available in the appropriate list. | Blocked — customer create UI/API not implemented in the inspected branch. |
| CUST-005 | Submit the add form with `custno` empty; then repeat with a value longer than five characters. | Required/length validation prevents submission; no row is created and a clear field-level error is shown. | Blocked — create form not implemented. |
| CUST-006 | Submit a duplicate `custno` matching an existing QA customer. | Duplicate is rejected; the existing row is unchanged, no second row is created, and an understandable error is shown. | Blocked — create form/API not implemented. |
| CUST-007 | Try each supported payment term (`COD`, `30D`, `45D`) and an unsupported value. | Supported values save; unsupported values are rejected without creating/updating a row. | Blocked — create form/API not implemented. |
| CUST-008 | Leave `custname` and `address` empty in separate submissions. | Behavior matches the approved field requirements. Confirm whether either field is required; the checked SQL schema allows both to be null. | Blocked — create form not implemented; product requirement needs confirmation. |

### Edit and delete

| ID | Scenario and steps | Expected result | Status |
| --- | --- | --- | --- |
| CUST-009 | Edit an existing QA customer's name, address, and payment term; save and reload the record. | The same customer is updated; changed values persist without altering its `custno` or creating a duplicate. | Blocked — edit UI/API not implemented. |
| CUST-010 | Open edit, change a value, then cancel/close without saving. | The change is discarded and stored values remain unchanged. | Blocked — edit UI not implemented. |
| CUST-011 | Delete/retire a customer with no dependent active sales; inspect the list and persisted row. | Customer is removed from active results by soft delete; record is not hard-deleted. Any confirmation behavior matches the UI requirement. | Blocked — delete UI/API not implemented. |
| CUST-012 | Attempt to delete a customer with dependent active sales, if the QA schema enforces the documented dependency rule. | The operation is safely rejected or follows the approved dependency policy; linked data remains intact. | Blocked — delete UI/API not implemented; verify policy against the deployed QA schema. |

### Search, filters, and role-based rows

| ID | Scenario and steps | Expected result | Status |
| --- | --- | --- | --- |
| CUST-013 | Search by exact and partial customer number/name; try different letter casing and a no-match term. | Matching records are shown consistently; a no-match state is clear. Confirm supported search fields and case behavior with the product owner. | Blocked — search UI/data not implemented; exact search contract not specified. |
| CUST-014 | Apply each available status/filter and combine filters with search; clear filters. | Results match selected criteria; clearing controls restores the unfiltered list. Confirm available filters with the product owner. | Blocked — filter UI/data not implemented; filter contract not specified. |
| CUST-015 | As an Admin, compare the list with QA fixtures containing active and soft-deleted customers. | Admin sees all rows, including inactive/soft-deleted rows, as specified by issue #86. | Blocked — customer row list and role-specific view not implemented. |
| CUST-016 | As an ordinary User, compare the list with the same fixtures. | User sees active rows only; inactive/soft-deleted rows are absent from the UI and inaccessible through the supported data path. | Blocked — customer row list and role-specific view not implemented. |

## Execution record

| Check | Result | Evidence / notes |
| --- | --- | --- |
| Tester UI check | Reported Pass | Tester says the UI works; exact build, steps, and evidence were not provided. |
| Customer route authorization | Not Run | `tests/module-pages.test.mjs` on `8a82b92` covers authorized and denied direct module routes; it is not present on the task branch based on `main`. Live UI behavior remains unverified. |
| Customer CRUD/search/filter/row visibility | Blocked | These operations are not implemented on the inspected `main` branch. |

No customer CRUD behavior is marked Pass based solely on source inspection or
the tester's general UI report. Re-run the blocked cases after implementation
and update each result with actual evidence.
