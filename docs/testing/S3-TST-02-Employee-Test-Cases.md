# S3-TST-02 — Employee Test Cases

## Execution context

- **Issue:** [#140 — Test cases: employee](https://github.com/aalmirah/INFOMAN_PROJECT/issues/140)
- **Prepared:** 2026-12-09
- **Code baseline:** `origin/main` at `69daa57`
- **Employee implementation:** Merged PR #197; Employee add/edit and soft-delete/restore flows are included in this baseline.
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the UI and expected behavior work. No specific build, per-case results, role/right setup, or sanitized evidence was supplied; this is a reported result, not an independently reproduced manual pass.
- **Data safety:** Use only synthetic employee records and approved QA accounts. Do not include real personnel data, credentials, cookies, or tokens in the report or evidence.

## Result definitions

- **Automated Pass:** The named existing automated assertion passed using mocked authorization/database behavior.
- **Reported Pass:** The tester reports success, but execution details/evidence are unavailable.
- **Not Run:** No case-specific live result was supplied and no matching automated assertion exists.
- **Blocked:** A required QA environment, account, or live database setup is unavailable.

## Employee contract under test

- Employee No. (`empno`) is required, unique, and at most **5 characters**.
- First Name and Last Name are required and at most **15 characters** each.
- Gender is required and limited to `M` or `F`.
- Birth Date and Hire Date must be valid calendar dates; Birth Date must be earlier than Hire Date.
- Separation Date is optional. When provided, it must be a valid calendar date on or after Hire Date; it may be cleared or set in the future.
- Active/Inactive list status is based on the separate soft-delete field `is_deleted`, not on whether Separation Date is populated.
- Delete is a soft delete; Restore reactivates the existing employee. Employee records and Job History links must not be physically deleted.
- Admin/Superadmin views may show status, stamp, status filters, and status counts. Regular User views are active-only and omit status/stamp; Add/Edit/Delete controls require their specific rights.
- Action rights are `hr.employee_add`, `hr.employee_edit`, and `hr.employee_delete`. Delete and Restore use the Delete right.

Run data-changing cases only in an isolated QA environment with synthetic employees and linked Job History fixtures. Record the build, role, rights, actual result, and sanitized evidence per case.

## Test cases

| ID | Preconditions and steps | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| EMP-001 | As Admin and Superadmin, open Employee Directory. Search by exact/partial Employee No., First Name, and Last Name; vary casing; combine search with Active, Inactive, and All; try a no-match term. | Search matches the supported fields; status filters and counts correspond to `is_deleted`; a no-match state is clear; rows are ordered by Employee No. | **Automated Pass (partial)** — API tests cover combined search/status and Admin filters/counts. Admin UI test covers status controls; a Superadmin-specific UI fixture is not isolated. | Reported Pass generally; no case-level evidence. |
| EMP-002 | As a standard User, open the directory and directly request `?status=all` and `?status=inactive`. Inspect returned fields, status/stamp columns, filters, and actions. | User receives active employees only regardless of requested status; status/stamp and status filters/counts are not exposed; actions are hidden unless the corresponding active right is granted. | **Automated Pass** — API tests verify active-only responses for all/inactive requests and omitted metadata; UI test verifies User view. | Reported Pass generally; no case-level evidence. |
| EMP-003 | With only Employee Add granted, create a valid unique Employee No. with required names, gender, Birth Date, and Hire Date. Repeat with blank/over-limit fields, invalid gender/date, extra client-supplied status/stamp/actor fields, and a duplicate Employee No. | Valid employee is created once. Invalid values or client-managed fields are rejected without mutation. Duplicate Employee No. returns a conflict; no second record is created. | **Automated Pass** — mutation API tests cover valid Add, invalid fields/system fields, authorization, and duplicate conflict; UI form test covers Add form behavior. | Reported Pass generally; no case-level evidence. |
| EMP-004 | With only Employee Edit granted, edit each supported field on an active record; try changing Employee No., invalid required values, and editing an inactive record. Open Edit, change a value, then cancel. | Valid fields persist on the same employee; Employee No. and system-managed fields cannot be changed; invalid edits are rejected; cancel leaves stored data unchanged; inactive records cannot be edited. | **Automated Pass (partial)** — API tests cover path identifier, unauthorized/system-field tampering, invalid data, and inactive/missing records; UI tests cover form behavior. Cancel behavior is not separately called out by an assertion. | Reported Pass generally; no case-level evidence. |
| EMP-005 | Try invalid calendar dates, a non-leap February 29, Birth Date equal to or later than Hire Date, and optional Separation Date earlier than Hire Date. Also test a valid leap date. | Invalid dates and invalid date ordering are rejected without mutation; valid calendar dates are accepted. Birth Date is strictly earlier than Hire Date; Separation Date cannot precede Hire Date. | **Automated Pass** — validation tests cover calendar validity and date relationships. | Reported Pass generally; no case-level evidence. |
| EMP-006 | Set a valid Separation Date, clear it, and set a future date. Then delete/restore the employee and compare Separation Date before and after each status change. | Separation Date is saved/cleared independently from Active/Inactive status. A future date is accepted. Soft delete/restore changes `is_deleted` only and retains the Separation Date. | **Automated Pass (partial)** — tests cover date-only mutation and soft-delete transitions. The code validates the Separation Date against Hire Date, not today's date. The automated suite does not explicitly test a date in the future or a live database round trip proving the date is retained across delete/restore. | Reported Pass generally; no case-level evidence. |
| EMP-007 | With only Employee Delete granted, delete an active employee with linked Job History; inspect Active/Inactive/All, then restore. Cancel each confirmation once. | Delete requires confirmation and marks the employee Inactive without hard deletion or loss of Job History. Restore requires confirmation and returns the same record to Active. Cancel makes no change. Stamp reflects the latest action. | **Automated Pass (partial)** — API/UI tests cover delete/restore operations, authorization, confirmations, and migration assertions for retained rows/stamps. Actual database trigger and audit-log persistence were not independently exercised. | Reported Pass generally; no case-level evidence. |
| EMP-008 | Test Admin, Superadmin, standard User with HR access, User with an action right but no HR module-access right, User with HR access but without each action right, and unauthenticated/unauthorized requests. Attempt direct API mutations as well as UI actions. | Module access and each action are independently authorized. Missing module/action rights deny access or mutation (401/403); no mutation occurs. Admin/Superadmin and explicitly granted rights receive only permitted actions. | **Automated Pass (partial)** — API tests cover Add/Edit/Delete/Restore rights and same-origin denial; list tests cover missing module access and action visibility. Live restricted-role account checks were not run. | Reported Pass generally; role/right fixtures not supplied. |

## Automated execution record

Command run against `origin/main` commit `69daa57`:

```powershell
node --test tests\employee-list-api.test.mjs tests\employee-list-ui.test.mjs tests\employee-mutations-api.test.mjs tests\employee-validation.test.mjs tests\employee-actor-mutation-migration.test.mjs
```

**Result: Pass — 29 tests passed, 0 failed.**

The tests cover mocked API/UI behavior, field/date validation, permission checks, and assertions over the migration definition. They do not prove live Supabase authorization, database triggers, audit-log persistence, or deployed account behavior.

## Findings and follow-up

- No case-specific live defect was supplied by the tester.
- The UI result is recorded as **Reported Pass**; it is not an independent case-by-case sign-off.
- Execute the matrix against an approved QA build and synthetic role fixtures, especially the separation-date/soft-delete distinction and the preservation of Job History links.
- Record any mismatch with exact steps, expected/actual results, build, role/right setup, and sanitized evidence. Keep unexecuted live checks marked Not Run.
