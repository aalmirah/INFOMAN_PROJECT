# S4-TST-03 — Seven Reports Test Cases

## Execution context

- **Issue:** [#222 — Report tests: all seven reports](https://github.com/aalmirah/INFOMAN_PROJECT/issues/222)
- **Code baseline:** `origin/main` at `9b65139`
- **Prepared:** 2026-12-10
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the UI and expected report outputs worked during testing. Recorded as **Manual Pass (tester-reported)**; no build, data fixture, role/right assignments, per-report results, or sanitized evidence was supplied for independent reproduction.
- **Data safety:** Use only synthetic QA sales, products, employees, and job-history records. Do not include real personnel or customer information, salaries, credentials, or tokens in evidence.

## Result definitions

- **Automated Pass:** The named assertion passed using mocked API/UI/database behavior or source-level print-style assertions.
- **Manual Pass (tester-reported):** Tester reports expected UI behavior; no independent evidence/build details were supplied.
- **Not Run:** No case-specific live result was supplied and the relevant behavior was not verified end-to-end automatically.
- **Blocked:** A required QA environment, account fixture, live database, or PDF output is unavailable.

## Reports and individual rights

Each report requires Reports module access plus its own report right. A right for one report does not authorize another report.

| Report | API report ID | Required right |
| --- | --- | --- |
| Product Master List (Current Price) | `product-master` | `reports.product_master` / `REPORT_PRODUCT_MASTER` |
| Active Employees | `active-employees` | `reports.active_employees` / `REPORT_ACTIVE_EMPLOYEES` |
| All Employees (Including Separated) | `all-employees` | `reports.all_employees` / `REPORT_ALL_EMPLOYEES` |
| Employee Job History | `employee-job-history` | `reports.employee_job_history` / `REPORT_EMPLOYEE_JOBHISTORY` |
| Top Customers | `top-customers` | `reports.top_customers` / `REPORT_TOP_CUSTOMERS` |
| Top Products | `top-products` | `reports.top_products` / `REPORT_TOP_PRODUCTS` |
| Top Sales | `top-sales` | `reports.top_sales` / `REPORT_TOP_SALES` |

The API checks the report-specific right for each report. Admin/Superadmin effective rights are determined by the authorization system; verify their effective report grants as well as regular User grants. Employee salary and Job History detail visibility also depend on HR access and View Job History rights, separately from the report right.

## Test cases

| ID | Preconditions and steps | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| RPT-001 | Open the Reports page with rights for all seven reports. Select each report in turn and inspect title, columns, rows, and empty/error state using a known synthetic fixture. | All seven reports render their correct report-specific columns and data: Product Master/current price; Active Employees; All Employees including separated staff; selected employee Job History; Top Customers; Top Products; Top Sales. No report shows another report's data. | **Automated Pass (partial)** — API suite has assertions for all seven report outputs; UI suite covers report navigation, Product Master, Active/All Employees, Employee Job History, and all three Top report tables/headers. Fixtures are mocked. | **Manual Pass (tester-reported)** — no per-report results or sanitized fixture evidence supplied. |
| RPT-002 | As a User, Admin, and Superadmin, request each report with only its own report right; then remove that right and try its direct API URL. Also try a different report right. | A report is available only when the actor's effective rights authorize it. Missing or mismatched report right is denied before underlying data is queried; having one report right does not grant another. | **Automated Pass** — API tests verify report list visibility, denial before data access, and per-report rights; Top reports are exercised with User, Admin, and Superadmin fixtures. Authorization is mocked. | **Manual Pass (tester-reported)** — exact role/right fixtures not supplied. |
| RPT-003 | For each of Top Customers, Top Products, and Top Sales, run with both date bounds, only From Date, only To Date, and no date bounds. Include records exactly on both selected boundary dates and records outside the range. | Date bounds are inclusive and affect the three Top reports only. One-sided/omitted bounds work as specified; out-of-range sales are excluded. | **Automated Pass (partial)** — API tests cover inclusive date filtering and optional bounds; UI tests verify filters reach report requests. Mocked dataset; not live database reconciliation. | **Manual Pass (tester-reported)** — no date fixture/results supplied. |
| RPT-004 | For each Top report, try Top N values of 1, a normal limit, 1000, 0, negative, decimal, malformed, and 1001. Verify ordering and ties. | Valid Top N is an integer from 1 through 1000; invalid values are rejected before querying. Results sort by report metric descending, then deterministic tie-breaker, and are limited to Top N rows. | **Automated Pass (partial)** — tests cover Top N upper/lower/decimal validation, top-row limiting, ranking, sorting, and Top Sales tie-breaks. | **Manual Pass (tester-reported)** — no case-level evidence supplied. |
| RPT-005 | Use a known synthetic fixture shared by Top Customers, Top Products, and Top Sales. Reconcile each Top Sale against active line quantities × price effective on its Sales Date; compare customer and product aggregates over the same date range. Check that inactive sales/lines are excluded. | Totals reconcile within the same date range and active-record rules. Top Customers group the same sale totals by customer; Top Products group quantity/amount by product; Top Sales list transaction totals. Product Master and employee reports are list/employee datasets, so they are not monetary-total comparisons. | **Automated Pass (partial)** — API tests assert fixture-derived aggregate values and exclude deleted rows, but do not perform a single explicit cross-report reconciliation assertion across all three endpoints. No live database cross-report comparison was run. | **Manual Pass (tester-reported)** — tester reports expected outputs; no reconciliation worksheet or sanitized values supplied. |
| RPT-006 | For Active Employees and Employee Job History, test User accounts with and without HR access/View Job History. For All Employees, compare User with Admin/Superadmin output. | Salary appears only when authorized by HR access and View Job History. Unauthorized response must omit salary values. Regular User output omits admin-only status/stamp; Admin/Superadmin may see administrative fields and permitted inactive history. | **Automated Pass** — API/UI tests cover HR-right salary gating, selected-employee history, active/inactive role projection, and hidden salary columns. Uses mocked rights/data. | **Manual Pass (tester-reported)** — no role/right fixture or evidence supplied. |
| RPT-007 | On each of the seven reports, inspect Print and Save as PDF actions. Use browser print preview, save a PDF, and inspect page orientation, report title/rows, clipped columns, date/Top N context, and absence of app navigation/buttons. | Print/PDF output shows the selected report clearly, with readable table content and no app navigation or action controls. Relevant report context is visible; filter inputs themselves may be hidden in print layout. | **Automated Pass (partial)** — UI tests assert print actions and call a mocked `window.print`; a CSS test checks printable sheet/layout rules. The automated suite does not produce or inspect a PDF file and does not click Save as PDF for every report. | **Manual Pass (tester-reported)** — no PDFs, browser/version, or per-report print evidence supplied. |
| RPT-008 | Submit invalid report ID, invalid date, reversed date range, malformed Top N, missing employee number, and an employee number outside permitted scope. Simulate a database query error. | Invalid inputs receive a safe client error; out-of-scope employee requests are denied/not found; query failures return an explicit service error without exposing database internals. | **Automated Pass** — API suite covers invalid ranges/Top N, unknown report and employee values, salary/employee scoping, and explicit query-failure response. | **Manual Pass (tester-reported)** — no case-specific evidence supplied. |

## Automated execution record

Command run against `origin/main` commit `9b65139`:

```powershell
node --test tests\reports-api.test.mjs tests\reports-ui.test.mjs
```

**Result: Pass — 24 tests passed, 0 failed.**

The API tests use mocked authorization and table responses; UI tests use mocked report responses and a stubbed `window.print`. The CSS test inspects print rules. These tests do not establish live Supabase/PostgreSQL accuracy, real role assignments, browser print-dialog behavior, or the contents of a saved PDF.

## Findings and follow-up

- No application defect was reported by the tester for the observed report UI.
- The manual result is **Manual Pass (tester-reported)**, not independently reproduced on a named build; per-report cases, roles, data, and evidence were not provided.
- No confirmed application defect was found in the focused automated run.
- **Live cross-report data reconciliation:** Not Run. Reconcile Top Customers, Top Products, and Top Sales against one controlled database fixture and capture sanitized totals.
- **Actual PDF artifact inspection:** Not Run in this automated session. Save and inspect a PDF for each report in the approved QA browser before marking export formatting independently verified.
- Confirm each User/Admin/Superadmin report-right and HR salary visibility combination against real approved QA accounts; test API denial as well as UI visibility.
