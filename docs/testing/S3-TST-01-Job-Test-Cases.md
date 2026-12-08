# S3-TST-01 — Job Test Cases

## Execution context

- **Parent issue:** [#139 — Test cases: department and job](https://github.com/aalmirah/INFOMAN_PROJECT/issues/139)
- **Scope in this PR:** Job only; Department cases are maintained in a separate PR.
- **Prepared:** 2026-12-09
- **Code baseline:** `origin/main` at `77e5e88`
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the UI and expected behavior work. No build, per-case steps, role/right setup, or sanitized evidence was supplied; this is a reported result, not an independently reproduced pass.
- **Data safety:** Use only synthetic jobs and approved QA accounts. Do not include real personnel data, credentials, cookies, or tokens in evidence.

## Result definitions

- **Automated Pass:** The named existing automated assertion passed using mocked authorization/database behavior.
- **Reported Pass:** The tester reports success, but execution details/evidence are unavailable.
- **Not Run:** No case-specific live result was supplied and no matching automated assertion exists.
- **Blocked:** A required QA environment, account, or live database setup is unavailable.

## Job contract under test

- Job Code (`jobcode`) is required, trimmed, unique, and at most **4 characters**.
- Job Description (`jobdesc`) is required and at most **20 characters**.
- Search matches code or description. Admin/Superadmin list views support Active, Inactive, and All with status counts.
- Standard Users receive active jobs only, even when requesting `?status=all`; user responses omit status/stamp and status counts.
- Delete is a soft delete (`is_deleted`); restore reactivates the existing row. The code remains reserved while inactive because it is the row's primary key.
- Deleting a Job with active Job History children is rejected with a conflict. Hard deletion is not an allowed UI action.
- Action rights are `hr.job_add`, `hr.job_edit`, and `hr.job_delete` (legacy aliases `JOB_ADD`, `JOB_EDIT`, `JOB_DELETE`). Delete and Restore use the Delete right.

Use an isolated QA database with synthetic active/inactive Jobs and, for the child restriction, approved active/inactive Job History fixtures. Record the tested build, role, exact rights, actual response/state, and sanitized evidence per case.

## Test cases

| ID | Preconditions and steps | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| JOB-01 | As Admin and Superadmin, open the Job list. Search by exact/partial code and description, vary letter case, try a no-match term, and switch Active/Inactive/All. | Matching rows and empty state are correct; filters and counts match seeded records; results are ordered by code. | **Automated Pass** — `job-list-api.test.mjs` GET test and `job-list-ui.test.mjs` list/filter coverage. | Reported Pass generally; no case-level evidence. |
| JOB-02 | As a standard User, open the list; request `?status=all` and `?status=inactive` directly with the User's authorized session. Inspect columns, controls, actions, and counts. | Only active jobs are returned, regardless of requested status. User response omits status, stamp, and inactive counts. | **Automated Pass** — `job-list-api.test.mjs` verifies an `all` request returns active-only rows and omits admin metadata; UI test verifies User view. | Reported Pass generally; no case-level evidence. |
| JOB-03 | With only Job Add granted, add a unique code/description; repeat with blank code/description, 5-character code, 21-character description, and duplicate code. Try reusing a soft-deleted code. | Valid row is created once. Invalid data is rejected without mutation. Duplicate and inactive-code reuse are rejected; restore the inactive row instead of recreating it. | **Automated Pass** — input limits, duplicate conflict, and UI submit are covered. Inactive-code reuse is not separately asserted. | Reported Pass generally; no case-level evidence. |
| JOB-04 | With only Job Edit granted, edit an active description; try blank/overlong description and edit an inactive job. Open Edit, change a value, then cancel. | Only the selected active row's description changes; invalid values are rejected; cancel leaves storage unchanged; Job Code is not changed. | **Automated Pass** — API valid/invalid edits and UI actions are covered. Confirm cancel/inactive edit during manual execution. | Reported Pass generally; no case-level evidence. |
| JOB-05 | With only Job Delete granted, delete an active job, inspect active/inactive/all lists, then restore it. Cancel each confirmation once. | Delete marks the existing row inactive; restore returns the same row to Active. Cancel makes no change; action is auditable; no hard delete occurs. | **Automated Pass** — API delete/restore and UI confirmation flows are covered. Live audit persistence is not verified. | Reported Pass generally; no case-level evidence. |
| JOB-06 | Seed one Job with an active Job History child and another without active children. Attempt Delete on both; repeat with only inactive Job History rows. | Active-child restriction returns a safe conflict and preserves rows/history. Eligible delete/restore follows the approved child policy. | **Automated Pass (mocked)** — API maps the child-trigger conflict to HTTP 409. The actual database trigger was not run. | Not Run independently; no live QA evidence. |
| JOB-07 | Test each role with no HR module access, then each action with its right removed/granted individually. Include unauthenticated access; exercise Admin, Superadmin, and standard User. | Unauthorized module access is denied (401/403); missing action right denies the endpoint without mutation; only the granted action is exposed/permitted. User status restriction remains enforced. | **Automated Pass (partial)** — action-right denials, positive mutation flow, User active-only projection, and Admin/Superadmin cases exist. No live role-restricted account test. | Reported Pass generally; role/right fixtures not supplied. |

## Automated execution record

Run against the `origin/main` baseline listed above:

```powershell
node --test tests\job-list-api.test.mjs tests\job-list-ui.test.mjs
```

**Result: Pass — 12 tests passed, 0 failed.**

These are mocked API/UI tests. They do not prove live Supabase authorization, database triggers, audit-log persistence, or deployed account rights.

## Findings and follow-up

- No confirmed live defect was supplied by the tester.
- Re-test soft-delete child restrictions and audit stamps against an approved QA database before claiming database-level verification.
- Record each actual live result with the build, role/right fixture, response/state, and sanitized evidence. Keep unexecuted cases Not Run.
