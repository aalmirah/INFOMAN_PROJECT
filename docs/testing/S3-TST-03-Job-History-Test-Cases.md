# S3-TST-03 — Job History Test Cases

## Execution context

- **Issue:** [#141 — Job history tests (effective date, salary)](https://github.com/aalmirah/INFOMAN_PROJECT/issues/141)
- **Related implementation/rule issues:** [#130 — Job History management](https://github.com/aalmirah/INFOMAN_PROJECT/issues/130), [#131 — Employee profile with job timeline](https://github.com/aalmirah/INFOMAN_PROJECT/issues/131), [#134 — Job History effective-date uniqueness](https://github.com/aalmirah/INFOMAN_PROJECT/issues/134)
- **Prepared:** 2026-12-09
- **Code baseline:** `origin/main` at `8514141`
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the UI and expected behavior work. No specific build, per-case results, role/right setup, or sanitized evidence was supplied; this is a reported result, not an independently reproduced manual pass.
- **Data safety:** Use only synthetic Job History records and approved QA accounts. Do not include real employee data, salaries, credentials, cookies, or tokens in evidence.

## Result definitions

- **Automated Pass:** The named automated assertion passed using mocked API/UI/database behavior, or a static migration assertion passed.
- **Reported Pass:** The tester reports success, but execution details/evidence are unavailable.
- **Not Run:** No case-specific live result was supplied and no matching automated assertion exists.
- **Blocked:** A required QA environment, account, or live database setup is unavailable.

## Job History contract under test

- Each record belongs to an Employee and references an existing Job and Department.
- Effective Date must be a real `YYYY-MM-DD` calendar date. Future dates may be saved and shown as future, but must not be resolved as the current assignment before they become effective.
- Salary is required, non-negative, accepts up to two decimal places, and is bounded at `99,999,999.99`; the UI displays it in USD.
- An employee may have at most one **active** history row per effective date. Different employees may share a date; inactive history does not occupy that employee/date slot. Restoring an inactive row must fail if another active row occupies the same employee/date.
- History rows are ordered by Effective Date descending, then Job Code ascending. Current assignment is the latest active row effective on or before the as-of date; the database view caps the as-of date at an earlier Separation Date and uses Job Code then Department Code as a deterministic legacy tie-breaker.
- Delete is soft delete; Restore retains the original history record and relationships. Admin/Superadmin can see inactive rows and administrative metadata. Regular Users need View Job History and receive active rows without status/stamp; restore is Admin/Superadmin-only.
- Add/Edit/Delete/Restore rights: `hr.job_history_add`, `hr.job_history_edit`, `hr.job_history_delete`; legacy codes are `JOBHISTORY_ADD`, `JOBHISTORY_EDIT`, `JOBHISTORY_DELETE`. Viewing requires `hr.job_history_view` / `JOBHISTORY_VIEW`.

Run data-changing cases only in an isolated QA database with synthetic Employees, Jobs, Departments, and Job History. Record the build, role/right assignment, actual result, and sanitized evidence per case.

## Test cases

| ID | Preconditions and steps | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| JH-001 | Open the history timeline for an employee with multiple active, inactive, past, and future entries. Compare order, Job/Department labels, salary, status, and stamps as Admin/Superadmin and as a User with View Job History. | Rows are scoped to that employee and ordered by Effective Date descending, with deterministic Job Code ordering for ties. Admin/Superadmin see inactive rows and status/stamp; User sees active rows only without those fields. Future rows are labeled and are not marked Current. Salary displays as USD. | **Automated Pass** — API and UI suites cover employee scoping, ordering, role metadata visibility, future/current markers, and USD formatting. | Reported Pass generally; no case-level evidence. |
| JH-002 | With Add right, add a promotion/transfer using an existing active Job and Department, a valid Effective Date, and a valid Salary. Include a salary with cents and zero; reload the timeline. | Record is created once for the route Employee, references are retained, dates and salary persist, and salary renders to two USD decimal places. | **Automated Pass (partial)** — API/UI tests cover Add payload, employee path, normal decimal salary, and reload; exact zero and maximum salary boundaries are not separately covered. | Reported Pass generally; no case-level evidence. |
| JH-003 | Submit Add/Edit with missing Job, Department, Effective Date, or Salary; impossible dates/leap days; malformed dates; negative, non-numeric, over-precision, or over-limit salary; nonexistent/inactive Employee, Job, or Department; and client-supplied actor fields. | Invalid inputs/references are rejected without mutation; valid calendar dates and permitted salary boundaries are accepted. Server uses the authenticated actor and does not trust client audit fields. | **Automated Pass (partial)** — mutation API suite covers invalid fields, references, salary, dates, and client actor fields. Test each boundary explicitly in QA. | Reported Pass generally; no case-level evidence. |
| JH-004 | Add two active entries for the same Employee and Effective Date using different Jobs; repeat with the same Job/date. Try the same date for another Employee, a different date for the same Employee, and replacing an inactive row at the same employee/date. | Duplicate active employee/date is rejected with a conflict; different dates or Employees are allowed; inactive history does not block a replacement. Database enforces the rule using `jobhistory_active_empno_effdate_uq`. | **Automated Pass (mocked)** — API test covers duplicate Add/Edit conflicts. Rollback SQL integration test `tests/s3-dba-02-jobhistory-effective-date.sql` covers database uniqueness cases, but was not run in this execution. | Not Run live; database integration result not supplied. |
| JH-005 | Edit an existing active record's Job, Department, Effective Date, and Salary. Try changing to an occupied active date; verify the original key identifies the record and only the selected entry changes. | Valid edit updates the selected record without creating a replacement. Duplicate effective date is rejected with no data loss; original record/relationship stays intact after rejection. | **Automated Pass (partial)** — API/UI suites cover edit with original path keys and duplicate conflict. Database state was mocked. | Reported Pass generally; no case-level evidence. |
| JH-006 | Delete an active record; cancel once and confirm once. Inspect active/inactive history and employee links. Restore an inactive row; attempt restore when a competing active row already exists at that date. | Cancel leaves data unchanged. Confirmed delete marks the row inactive without hard deletion. Restore reactivates the original row; conflicting restore is rejected; history/relationships remain intact. | **Automated Pass (partial)** — API/UI and restore-migration tests cover soft delete, confirmation, restore, rights, and duplicate restore response. Live database trigger/audit persistence not tested. | Reported Pass generally; no case-level evidence. |
| JH-007 | Seed an Employee with multiple active rows at past/current/future dates, one inactive latest row, same-date legacy tie rows, no history, and a Separation Date earlier than today. Inspect profile/current assignment as Admin/User. | Current assignment is the latest eligible active row no later than `CURRENT_DATE`, capped at an earlier Separation Date. Future/inactive rows are not current. Legacy tie is deterministic by Job Code then Department Code. Employees with no eligible history remain visible with NULL assignment fields. | **Automated Pass (partial)** — Job History UI tests verify descending order/current/future indicators. SQL view edge cases are specified in `tests/s3-dba-01-employee-current-assignment.sql`, but the database integration script was not run. | Not Run live; SQL/view result not supplied. |
| JH-008 | Test unauthenticated access; User without View; User with View; each Add/Edit/Delete right independently absent/present; User restore attempt; Admin/Superadmin restore. Include direct API requests. | Unauthorized requests are denied without exposing rows or calling mutation RPCs. Each action requires its own right; User restore is denied; Admin/Superadmin restore is permitted subject to state and uniqueness constraints. | **Automated Pass (partial)** — API tests cover rights, denial before RPC, role-specific view, and User restore denial. No live restricted-account test. | Reported Pass generally; no role/right fixture evidence. |

## Automated execution record

Command run against `origin/main` commit `8514141`:

```powershell
node --test tests\job-history-api.test.mjs tests\job-history-ui.test.mjs tests\job-history-restore-migration.test.mjs
```

**Result: Pass — 28 tests passed, 0 failed.**

The API/UI suites use mocked database and authorization responses. The migration test inspects migration definitions; neither proves live PostgreSQL behavior. The rollback-only database integration scripts `tests/s3-dba-01-employee-current-assignment.sql` and `tests/s3-dba-02-jobhistory-effective-date.sql` were **Not Run** because no QA database connection was provided.

## Findings and follow-up

- No case-specific live defect was supplied by the tester.
- The UI result is recorded as **Reported Pass**; it is not an independent case-by-case sign-off.
- Run the two rollback-only SQL integration scripts against the approved isolated HOPE QA database after confirming migrations 009 and 010 are applied.
- Verify salary boundary values, malformed/missing inputs, duplicate employee/date behavior, conflicting restore, salary visibility by approved role/right, and current-assignment behavior with seeded records.
- Keep any unexecuted live checks marked Not Run; attach only sanitized evidence and record the tested build and role/right fixture.
