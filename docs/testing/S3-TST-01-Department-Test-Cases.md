# S3-TST-01 — Department Test Cases

## Execution context

- **Parent issue:** [#139 — Test cases: department and job](https://github.com/aalmirah/INFOMAN_PROJECT/issues/139)
- **Scope in this PR:** Department only; Job cases are maintained in a separate PR.
- **Prepared:** 2026-12-09
- **Code baseline:** `origin/main` at `77e5e88`
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the UI and expected behavior work. No build, per-case steps, role/right setup, or sanitized evidence was supplied; this is a reported result, not an independently reproduced pass.
- **Data safety:** Use only synthetic departments and approved QA accounts. Do not include real personnel data, credentials, cookies, or tokens in evidence.

## Result definitions

- **Automated Pass:** The named existing automated assertion passed using mocked authorization/database behavior.
- **Reported Pass:** The tester reports success, but execution details/evidence are unavailable.
- **Not Run:** No case-specific live result was supplied and no matching automated assertion exists.
- **Blocked:** A required QA environment, account, or live database setup is unavailable.

## Department contract under test

- Department Code (`deptcode`) is required, trimmed, unique, and at most **3 characters**.
- Department Name (`deptname`) is required in the application and at most **20 characters**.
- Search matches code or name. Admin/Superadmin list views support Active, Inactive, and All with status counts.
- Delete is a soft delete (`is_deleted`); restore reactivates the existing row. The code remains reserved while inactive because it is the row's primary key.
- Deactivating a department with active Job History children is rejected with a conflict. Hard deletion is not an allowed UI action.
- Action rights are `hr.department_add`, `hr.department_edit`, and `hr.department_delete` (legacy aliases `DEPARTMENT_ADD`, `DEPARTMENT_EDIT`, `DEPARTMENT_DELETE`). Delete and Restore use the Delete right.

Use an isolated QA database with synthetic active/inactive department records and, for the child restriction, approved active/inactive Job History fixtures. Record the tested build, role, exact rights, actual response/state, and sanitized evidence per case.

## Test cases

| ID | Preconditions and steps | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| DEPT-01 | As Admin and Superadmin, open the Department list. Search by exact/partial code and name, vary letter case, try a no-match term, and switch Active/Inactive/All. | Matching rows and empty state are correct; filters and counts match the seeded records; results are ordered by code. | **Automated Pass** — `department-list-api.test.mjs` GET test and `department-list-ui.test.mjs` list/filter coverage. | Reported Pass generally; no case-level evidence. |
| DEPT-02 | As a standard User, open the list and inspect columns, status controls, actions, and counts. Also request `?status=all` and `?status=inactive` directly with the User's authorized session. | User UI omits admin-only status/stamp/filter controls. Confirm the intended API policy for inactive rows: UI defaults to Active, but current Department API accepts a User-supplied status filter. | **Partial** — automated checks cover the UI/response shape and a User `status=all` request, but do not assert that inactive rows are withheld from direct requests. | Not Run by case; expected direct-API policy needs confirmation. |
| DEPT-03 | With only Department Add granted, add a new unique code/name; repeat with blank code/name, 4-character code, 21-character name, and a duplicate code. Try reusing a soft-deleted code. | Valid row is created once. Invalid input is rejected without mutation. Duplicate and inactive-code reuse are rejected; an inactive row must be restored rather than recreated. | **Automated Pass** — add limits, duplicate conflict, and invalid input are covered. Inactive-code reuse is not separately asserted. | Reported Pass generally; no case-level evidence. |
| DEPT-04 | With only Department Edit granted, edit the name on an active record; try blank/overlong name and edit an inactive record. Open Edit, change a value, then cancel. | Only the selected active row's name changes; invalid values are rejected; cancel leaves storage unchanged; Department Code is not changed. | **Automated Pass** — valid edit, invalid name, and UI operation are covered. Cancel/inactive edit should be confirmed in the UI execution record. | Reported Pass generally; no case-level evidence. |
| DEPT-05 | With only Department Delete granted, delete an active row, inspect active/inactive/all lists, then restore it. Cancel each confirmation once. | Delete marks the existing row inactive; restore returns the same row to Active. Cancel makes no change; action is auditable; no hard delete occurs. | **Automated Pass** — API edit/delete/restore and UI confirmation flows are covered. Live audit persistence is not verified. | Reported Pass generally; no case-level evidence. |
| DEPT-06 | Seed one Department with an active Job History child and another with no active children. Attempt Delete on both; repeat with only inactive child history. | Active-child restriction returns a safe conflict and preserves rows/children. Eligible delete/restore follows the approved child policy. | **Automated Pass (mocked)** — API maps the child-trigger conflict to HTTP 409. The actual database trigger was not run. | Not Run independently; no live QA evidence. |
| DEPT-07 | Test each role with no HR module access, then test each action with its right removed and granted one at a time. Include unauthenticated access; exercise Admin and Superadmin. | Unauthorized module access is denied (401/403); missing action right denies the endpoint and causes no mutation; only the granted action is exposed/permitted. Admin/Superadmin authorized actions follow their assigned rights. | **Automated Pass (partial)** — action-right denials, positive mutations, User action projection, and Admin/Superadmin cases exist. No live role-restricted account test. | Reported Pass generally; role/right fixtures not supplied. |

## Automated execution record

Run against the `origin/main` baseline listed above:

```powershell
node --test tests\department-list-api.test.mjs tests\department-list-ui.test.mjs
```

**Result: Pass — 13 tests passed, 0 failed.**

These are mocked API/UI tests. They do not prove live Supabase authorization, database triggers, audit-log persistence, or deployed account rights.

## Findings and follow-up

- No confirmed live defect was supplied by the tester.
- **Permission-policy check:** The Department page defaults Users to Active, but the API derives its response status from the supplied status parameter. Confirm whether standard Users must be prevented from requesting inactive/all records directly; add/execute a test against the agreed policy before marking this case Pass.
- Re-test soft-delete child restrictions and audit stamps against an approved QA database before claiming database-level verification.
- Record each actual live result with the build, role/right fixture, response/state, and sanitized evidence. Keep unexecuted or policy-pending cases Not Run.
