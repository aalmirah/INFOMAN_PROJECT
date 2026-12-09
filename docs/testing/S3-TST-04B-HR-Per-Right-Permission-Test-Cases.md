# S3-TST-04B — HR Per-Right Permission Test Cases

## Execution context

- **Issue:** [#142 — Salary visibility and HR per-right permission tests](https://github.com/aalmirah/INFOMAN_PROJECT/issues/142)
- **Code baseline:** `origin/main` at `2fdb677`
- **Prepared:** 2026-12-10
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the UI and expected behavior work. No build, per-case results, role/right assignments, or sanitized evidence was supplied; this is a reported result, not an independently reproduced manual pass.
- **Data safety:** Use only synthetic HR records and approved QA accounts. Do not include real employee data, credentials, cookies, or tokens in evidence.

## Result definitions

- **Automated Pass:** The named assertion passed using mocked API/UI/database behavior or authorization fixtures.
- **Reported Pass:** The tester reports success, but execution details/evidence are unavailable.
- **Not Run:** No case-specific live result was supplied and no matching automated assertion exists.
- **Blocked:** A required QA environment, account, or live database setup is unavailable.

## Permission matrix

Regular Users require HR module access and the exact action right. A grant for one action must not authorize another. Admin and Superadmin receive implicit access to operational rights.

| HR area | Module access | Add | Edit | Delete |
| --- | --- | --- | --- | --- |
| Human Resources | `hr.access` / `HR_ACCESS` | — | — | — |
| Department | HR access | `hr.department_add` / `DEPARTMENT_ADD` | `hr.department_edit` / `DEPARTMENT_EDIT` | `hr.department_delete` / `DEPARTMENT_DELETE` |
| Job | HR access | `hr.job_add` / `JOB_ADD` | `hr.job_edit` / `JOB_EDIT` | `hr.job_delete` / `JOB_DELETE` |
| Employee | HR access | `hr.employee_add` / `EMPLOYEE_ADD` | `hr.employee_edit` / `EMPLOYEE_EDIT` | `hr.employee_delete` / `EMPLOYEE_DELETE` |
| Job History | HR access | `hr.job_history_add` / `JOBHISTORY_ADD` | `hr.job_history_edit` / `JOBHISTORY_EDIT` | `hr.job_history_delete` / `JOBHISTORY_DELETE` |

This report covers HR module access and Department, Job, Employee, and Job History mutation rights. Job History reading and salary visibility are covered in the separate companion report/PR.

Run data-changing cases only in an isolated QA database with synthetic records. For each manual case, record the tested build, role, exact granted rights, actual result, and sanitized evidence.

## Test cases

| ID | Preconditions and steps | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| HRR-001 | As a User, retain HR module access and independently grant/remove each Department Add, Edit, and Delete right. Check the matching controls and attempt each direct API action with its right absent. | Only the matching permitted action is available. The direct request for a missing right is denied without mutation; other Department rights do not grant it. | **Automated Pass (partial)** — Department API tests cover action-right enforcement, and UI tests cover permitted actions. Existing UI tests do not isolate every right/control permutation. | Reported Pass generally; no per-action result or role/right fixture supplied. |
| HRR-002 | Repeat HRR-001 independently for Job Add, Edit, and Delete. | Each Job action requires its own right; a missing right is denied, and a different action right does not bypass the check. | **Automated Pass (partial)** — Job API tests cover mutation authorization; UI tests cover role/action behavior but not every isolated right combination. | Reported Pass generally; no per-action evidence supplied. |
| HRR-003 | Repeat HRR-001 independently for Employee Add, Edit, and Delete. Include direct API requests with the corresponding right absent. | Each Employee action requires its own right. Unauthorized direct requests are denied and do not mutate employee data. | **Automated Pass (partial)** — Employee mutation API tests exercise Add/Edit/Delete authorization and denial; UI tests cover role-specific controls. Persistence is mocked. | Reported Pass generally; no live direct-API result supplied. |
| HRR-004 | As a User, grant Job History Add, Edit, or Delete one at a time. For each action, test the permitted request, then test other ungranted actions. Try Restore with Delete right; repeat Restore as Admin/Superadmin. | Each mutation requires its own right. User Restore is denied even with Delete; Admin/Superadmin Restore is allowed when record state permits. | **Automated Pass (partial)** — Job History API tests check missing mutation rights before profile lookup/RPC, User soft-delete, and role-specific restore. UI suite does not establish every individual-right control combination. | Reported Pass generally; live account/API checks not supplied. |
| HRR-005 | Retain HR module access and grant only one action right for a module. Attempt all other mutations for that module, then inspect the records. Repeat with no action rights and with Admin/Superadmin. | Module access alone does not grant Add/Edit/Delete. A right for one action cannot authorize another; denials leave data unchanged. Admin/Superadmin have implicit operational rights. | **Automated Pass (partial)** — Rights authorization tests cover module-access/action-right separation; API tests cover individual denials. Tests use mocked authorization/storage and do not verify persisted live data. | Not Run live; account/database evidence not supplied. |

## Automated execution record

Command run against `origin/main` commit `2fdb677`:

```powershell
node --test tests\department-list-api.test.mjs tests\department-list-ui.test.mjs tests\job-list-api.test.mjs tests\job-list-ui.test.mjs tests\employee-list-api.test.mjs tests\employee-list-ui.test.mjs tests\employee-mutations-api.test.mjs tests\job-history-api.test.mjs tests\rights-authorization.test.mjs
```

**Result: Pass — 74 tests passed, 0 failed.**

The API tests use mocked authorization/database behavior and the UI tests use mocked network responses. They do not prove live Supabase/PostgreSQL/RLS enforcement, actual account grants, or persisted state after a real denied request.

## Findings and follow-up

- No case-specific defect was supplied by the tester. The general UI result is recorded as **Reported Pass**, not independent case-by-case sign-off.
- No live QA environment, role/right fixtures, or sanitized execution evidence was provided. Live account-based and direct-API checks remain **Not Run**.
- Exercise each action right independently in the approved QA environment, including UI control visibility, direct API rejection, and unchanged database state after denial.
- Record any actual permission mismatch as a defect with sanitized request/response evidence.
