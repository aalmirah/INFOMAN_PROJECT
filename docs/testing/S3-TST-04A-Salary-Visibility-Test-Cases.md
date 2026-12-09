# S3-TST-04A — Salary Visibility Test Cases

## Execution context

- **Issue:** [#142 — Salary visibility and HR per-right permission tests](https://github.com/aalmirah/INFOMAN_PROJECT/issues/142)
- **Related implementation:** [#234 — Salary visibility and View Job History right](https://github.com/aalmirah/INFOMAN_PROJECT/pull/234)
- **Code baseline:** `origin/main` at `2fdb677`
- **Prepared:** 2026-12-10
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the UI and expected behavior work. No build, per-case results, role/right assignments, or sanitized evidence was supplied; this is a reported result, not an independently reproduced manual pass.
- **Data safety:** Use only synthetic employee/job-history records and approved QA accounts. Do not include real employee data, salaries, credentials, cookies, or tokens in evidence.

## Result definitions

- **Automated Pass:** The named assertion passed using mocked API/UI/database behavior or authorization fixtures.
- **Reported Pass:** The tester reports success, but execution details/evidence are unavailable.
- **Not Run:** No case-specific live result was supplied and no matching automated assertion exists.
- **Blocked:** A required QA environment, account, or live database setup is unavailable.

## Access rules under test

Reading Job History requires `hr.job_history_view` / `JOBHISTORY_VIEW` and HR module access. Admin and Superadmin receive implicit access to operational rights. A regular User with View Job History can receive salary for permitted active history. A User without that right must not retrieve Job History or salary, including through a direct API request. Regular Users do not receive administrative status/stamp fields; Admin/Superadmin can see active and inactive records and those fields. The UI formats salary as USD.

## Test cases

| ID | Preconditions and steps | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| SAL-001 | Sign in as a regular User with HR access but without `JOBHISTORY_VIEW`. Check the Employee UI, then send a direct GET request to the selected employee's Job History endpoint. | No Job History control/dialog is available. The API denies the request without returning a history collection or salary values; response uses `Cache-Control: no-store`. | **Automated Pass** — Employee UI test covers the hidden control; Job History API test asserts denial, absence of history/salary, and no-store response. Authorization is mocked. | Reported Pass generally; no live restricted-account request or evidence supplied. |
| SAL-002 | Sign in as a regular User with HR access and `JOBHISTORY_VIEW`, but without Job History Add/Edit/Delete rights. Open an employee with active, future, and inactive history; inspect the API response. | User can view permitted history including salary. Only active rows are returned, without status/stamp fields. No mutation action is authorized by the View right alone. | **Automated Pass (partial)** — API/UI tests cover User history scope, returned fields, and salary. Existing tests do not demonstrate live account grants or each View-only control combination. | Reported Pass generally; no role/right fixture or sanitized evidence supplied. |
| SAL-003 | Sign in as Admin and Superadmin and inspect an employee with active and inactive history in the UI and API. | Both roles can view active/inactive records, including salary, status, and stamp. Salary is displayed in USD with two decimal places. | **Automated Pass** — Job History API/UI tests cover Admin/Superadmin rows and fields and USD formatting using mocked records. | Reported Pass generally; no role-specific evidence supplied. |
| SAL-004 | Try to read Job History without a valid authenticated/authorized session and try to request a different employee's history through the direct endpoint. | Requests are denied or scoped to the requested authorized employee. No other employee's salary/history is returned. | **Automated Pass (partial)** — API tests cover denied View access and employee scoping. Tests use mocked authorization and records, not live accounts or database policies. | Not Run live; no QA environment/account supplied. |

## Automated execution record

Command run against `origin/main` commit `2fdb677`:

```powershell
node --test tests\employee-list-ui.test.mjs tests\job-history-api.test.mjs tests\job-history-ui.test.mjs
```

**Result: Pass — 33 tests passed, 0 failed.**

These UI/API tests use mocked network, authorization, and data. They do not prove live Supabase/PostgreSQL/RLS enforcement, actual account grants, or production salary confidentiality.

## Findings and follow-up

- No case-specific defect was supplied by the tester. The general UI result is recorded as **Reported Pass**, not independent case-by-case sign-off.
- Live role-based salary access and direct-API denial checks remain **Not Run** because no QA environment, account fixtures, or sanitized evidence was provided.
- In the approved QA environment, validate direct API reads as a User without View Job History, a User with View only, Admin, and Superadmin. Confirm that no unauthorized response contains salary and that authorized User responses contain only the intended active rows and fields.
- Record any actual salary exposure with sanitized evidence only; never use real employee salary data in test artifacts.
