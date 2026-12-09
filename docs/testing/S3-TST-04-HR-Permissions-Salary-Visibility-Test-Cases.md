# S3-TST-04 — HR Permissions and Salary Visibility Test Cases

## Execution context

- **Issue:** [#142 — Salary visibility and HR per-right permission tests](https://github.com/aalmirah/INFOMAN_PROJECT/issues/142)
- **Related implementation:** [#234 — Salary visibility and View Job History right](https://github.com/aalmirah/INFOMAN_PROJECT/pull/234)
- **Code baseline:** `origin/main` at `2fdb677`
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the UI and expected behavior work. No build, per-case results, role/right assignments, or sanitized evidence was supplied; this is a reported result, not an independently reproduced manual pass.
- **Data safety:** Use synthetic employee/job-history records and approved QA accounts. Do not include real employee data, salaries, credentials, cookies, or tokens in evidence.

## Result definitions

- **Automated Pass:** The named assertion passed using mocked API/UI/database behavior or authorization fixtures.
- **Reported Pass:** The tester reports success, but execution details/evidence are unavailable.
- **Not Run:** No case-specific live result was supplied and no matching automated assertion exists.
- **Blocked:** A required QA environment, account, or live database setup is unavailable.

## Permission contract under test

Regular Users require HR module access and the specific right for each operation. Admin and Superadmin receive implicit access to operational rights. The action rights are independent:

| HR area | Add | Edit | Delete |
| --- | --- | --- | --- |
| Department | `hr.department_add` / `DEPARTMENT_ADD` | `hr.department_edit` / `DEPARTMENT_EDIT` | `hr.department_delete` / `DEPARTMENT_DELETE` |
| Job | `hr.job_add` / `JOB_ADD` | `hr.job_edit` / `JOB_EDIT` | `hr.job_delete` / `JOB_DELETE` |
| Employee | `hr.employee_add` / `EMPLOYEE_ADD` | `hr.employee_edit` / `EMPLOYEE_EDIT` | `hr.employee_delete` / `EMPLOYEE_DELETE` |
| Job History | `hr.job_history_add` / `JOBHISTORY_ADD` | `hr.job_history_edit` / `JOBHISTORY_EDIT` | `hr.job_history_delete` / `JOBHISTORY_DELETE` |

Job History reading requires `hr.job_history_view` / `JOBHISTORY_VIEW`. A User with this right may see salary in their permitted history; a User without it must not retrieve history or salary through the direct API. Admin/Superadmin can see active and inactive history and administrative status/stamp fields. Regular Users see active history only and do not receive those administrative fields. Restore is Admin/Superadmin-only, even for a User with the Job History Delete right.

Run data-changing cases only in an isolated QA database with synthetic data. For each manual case, record the tested build, role, exact granted rights, actual result, and sanitized evidence.

## Test cases

| ID | Preconditions and steps | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| HRP-001 | Sign in as Admin, Superadmin, and a regular User with/without `hr.access`. Open the HR module. | Admin/Superadmin can access HR. A User without HR module access is denied; a User with access can open the module, subject to individual action rights. | **Automated Pass (partial)** — rights suite verifies Admin/Superadmin implicit operational rights and module-access versus action-right separation. This execution does not establish live HR account configuration. | Reported Pass generally; no role/right fixture or case-specific evidence. |
| HRP-002 | As a User, independently grant and remove Department Add, Edit, and Delete. Check each control, then submit corresponding direct API requests with the right absent. Repeat separately for Job and Employee actions. | Only the corresponding permitted action is available. Each missing right denies its direct mutation request; a different action right must not authorize it. Admin/Superadmin can perform authorized operational actions. | **Automated Pass (partial)** — Department, Job, and Employee API/UI suites cover mutation authorization and role-specific controls. UI tests do not independently exercise every action/right combination; no live account/API test was run. | Reported Pass generally; no per-action result supplied. |
| HRP-003 | As a User without `JOBHISTORY_VIEW`, attempt to open Job History in the Employee UI, then send a direct GET request for an employee's history. | The UI does not offer the history dialog. The API denies the request and returns neither a `jobHistory` collection nor salary values; the response is not cacheable. | **Automated Pass** — Employee UI test covers the hidden control; Job History API test asserts denial, absence of history/salary, and `Cache-Control: no-store`. Authorization is mocked. | Reported Pass generally; live restricted-account request not run. |
| HRP-004 | As a User with `JOBHISTORY_VIEW`, view an employee with active, future, and inactive history. Compare the API response and UI to Admin/Superadmin. | The User can view permitted history including salary, but only active rows and without status/stamp. Admin/Superadmin can also see inactive rows and those admin fields. Salary is formatted as USD in the UI. | **Automated Pass** — Job History API/UI tests cover role-specific fields, active-only User results, salary availability for an authorized User, and USD formatting. Uses mocked records. | Reported Pass generally; no role-specific fixture or evidence supplied. |
| HRP-005 | As a User, grant `JOBHISTORY_ADD`, `JOBHISTORY_EDIT`, and `JOBHISTORY_DELETE` one at a time. For each, attempt the permitted and a different ungranted mutation through the UI and direct API. Attempt Restore with Delete right; repeat Restore as Admin/Superadmin. | Each mutation requires its own right; a missing right is denied before mutation. User Restore remains denied even with Delete. Admin/Superadmin Restore is allowed when record state permits. | **Automated Pass (partial)** — Job History API tests check each missing mutation right before profile lookup/RPC, User delete, and User/Admin/Superadmin restore behavior. The UI suite does not establish every individual-right control combination. | Reported Pass generally; direct live API results not supplied. |
| HRP-006 | For each HR entity, try an action with its right removed while retaining module access and other action rights. Inspect data after the denied request. | Denial does not alter records; grants for other actions do not bypass the missing action right. | **Automated Pass (partial)** — API suites exercise denial paths; mocked storage/RPC means persisted database state and real RLS behavior are not proven. | Not Run live; database/account evidence not supplied. |

## Automated execution record

Command run against `origin/main` commit `2fdb677`:

```powershell
node --test tests\department-list-api.test.mjs tests\department-list-ui.test.mjs tests\job-list-api.test.mjs tests\job-list-ui.test.mjs tests\employee-list-api.test.mjs tests\employee-list-ui.test.mjs tests\employee-mutations-api.test.mjs tests\job-history-api.test.mjs tests\job-history-ui.test.mjs tests\rights-authorization.test.mjs
```

**Result: Pass — 82 tests passed, 0 failed.**

The API tests use mocked authorization/database behavior and the UI tests use mocked network responses. These results validate the tested application paths but do not prove live Supabase/PostgreSQL/RLS enforcement, actual account grants, or production salary confidentiality.

## Findings and follow-up

- No case-specific defect was supplied by the tester. The reported UI pass is not an independent case-by-case sign-off.
- No live QA environment, role/right fixtures, or sanitized execution evidence was provided. Live account-based and direct-API permission checks remain **Not Run**.
- Verify in the approved QA environment that a User without View Job History cannot retrieve salary via direct API, while a User with the right can see only the intended history fields. Verify Admin/Superadmin access separately.
- Exercise each HR action right independently in the UI and API, including denied requests and unchanged data after denial. Confirm the live database policies and authorization RPCs with an authorized QA database.
- Record any actual authorization mismatch or salary leak as a defect with sanitized request/response evidence; do not include salary values from real personnel records.
