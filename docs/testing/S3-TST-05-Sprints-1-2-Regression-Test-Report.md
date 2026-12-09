# S3-TST-05 — Sprint 1–2 Regression Test Report

## Test execution context

- **Issue:** [#143 — Regression test of Sprints 1–2](https://github.com/aalmirah/INFOMAN_PROJECT/issues/143)
- **Code baseline:** `origin/main` at `2fdb677`
- **Prepared:** 2026-12-10
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the Sprint 1–2 UI workflows work. No build, per-case results, role/right fixtures, or sanitized evidence was supplied; this is a general Reported Pass, not an independently reproduced manual sign-off.
- **Test-data safety:** Use only approved synthetic QA accounts and data. Do not include passwords, reset URLs, session cookies, tokens, or real user/customer information in this report or evidence.

## Result definitions

- **Automated Pass:** The named assertion passed using mocked authentication, network, authorization, or database responses, or a static migration-definition check.
- **Reported Pass:** The tester reports success, but execution details/evidence are unavailable.
- **Automated Fail:** A named automated assertion failed. The failure is described with enough detail to distinguish application behavior from test-harness setup.
- **Not Run:** No case-specific live result was supplied and no matching automated assertion exists.
- **Blocked:** A required QA account, environment, database, or external service is unavailable.

## Regression results

| ID | Regression area | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| S1-REG-01 | Login, logout, session refresh, and protected routes | Only eligible authenticated users can access protected pages/APIs. Logout or an invalid/expired session cannot continue accessing protected content. | **Automated Pass (partial)** — dashboard context, direct module URLs, protected API denial, and module-page authorization assertions passed. No end-to-end login/logout or real session-cookie flow is included in this run. | Reported Pass generally; no case-specific steps or evidence supplied. |
| S1-REG-02 | Password reset and first-login password setup | Valid recovery/setup flows allow an authorized password change; invalid or expired links and unauthorized setup are rejected safely. | **Not Run end-to-end** — no direct reset-link or first-login password-change test was included. The account email dispatcher suite passed, but does not prove a real reset email, recovery callback, or password update. | Reported Pass generally; reset/setup scenarios not separately evidenced. |
| S1-REG-03 | User Management and account actions | Role-appropriate users can view and manage eligible accounts; approval, block/unblock, role changes, and last-Superadmin safeguards behave correctly. | **Automated Pass** — User Management visibility and account-action suites passed using mocked services. | Reported Pass generally; no live role/status fixtures supplied. |
| S1-REG-04 | Roles, rights, and module access | Each action requires its corresponding active right; module access alone does not grant actions; unauthorized users cannot access protected features. | **Automated Pass** — rights authorization, rights dialog, rights management, protected API, and module-page assertions passed. These use mocked authorization/database behavior. | Reported Pass generally; no live restricted-account checks supplied. |
| S2-REG-01 | Customer CRUD, search, filters, and status | Authorized actions succeed, unauthorized actions are denied, and search/status/payment-term filters preserve expected results. | **Automated Pass** — Customer API and UI suites passed, including CRUD, filters, rights, soft-delete, and restore paths with mocked data. | Reported Pass generally; no case-specific data/build supplied. |
| S2-REG-02 | Product CRUD, current price, soft delete, and restore | Product actions honor the assigned rights, preserve related price/sales-detail records, and show correct current/active/inactive state. | **Automated Pass** — Product API/UI suites passed, including mutation authorization, current-price date behavior, deletion/restore, and migration-definition assertions. Database state was mocked or statically inspected. | Reported Pass generally; no live product/price database evidence supplied. |
| S2-REG-03 | Price History add/edit/delete/restore and effective dates | Authorized mutations preserve the selected records and sales details; invalid/duplicate effective dates and unauthorized actions are rejected. | **Automated Pass** — Price History API/UI suites passed for add/edit/soft-delete/restore, rights, validation, and migration-definition checks. No live database/RLS execution. | Reported Pass generally; no case-specific evidence supplied. |
| S2-REG-04 | Cross-module permission isolation and delete constraints | A right in one area does not grant another action/module. Customer deletion with active child records follows the database restriction and records state/audit changes correctly. | **Automated Pass (partial)** — authorization suites and mocked mutation paths passed. **Live active-child trigger, audit-log persistence, and RLS behavior were Not Run.** | Reported Pass generally; no live database evidence supplied. |
| S3-REG-01 | Sprint 3 change cross-check: dashboard links to business modules | Existing module destinations continue to resolve to their matching protected modules. | **Automated Fail (test harness)** — `tests/dashboard.test.mjs` fails in “each business destination renders the matching protected module” before completing its assertions. The test loader throws `Unexpected dependency: @/lib/auth/rights-authorization` while compiling the Human Resources page; the test does not provide a stub for that imported module. This is a test setup failure, not evidence of a failed live route. | Not Run live. |

## Automated execution record

Command run against `origin/main` commit `2fdb677`:

```powershell
node --test tests\account-email-dispatcher.test.mjs tests\auth-user-fetch.test.mjs tests\dashboard.test.mjs tests\module-pages.test.mjs tests\protected-api.test.mjs tests\rights-authorization.test.mjs tests\rights-dialog.test.mjs tests\rights-management.test.mjs tests\user-management-account-actions.test.mjs tests\user-management-visibility.test.mjs tests\customer-list-api.test.mjs tests\customer-list-ui.test.mjs tests\product-list-api.test.mjs tests\product-list-ui.test.mjs tests\price-history-api.test.mjs tests\price-history-ui.test.mjs
```

**Result: 197 passed, 1 failed (198 total).** The single failure is the dashboard test-harness dependency described above. Running `node --test tests\dashboard.test.mjs` separately reproduced the same failure: 12 passed, 1 failed.

All API and UI suites in this run use mocks; migration tests inspect SQL definitions rather than exercising a live PostgreSQL database. The automated results do not prove actual authentication provider/email delivery, live user-role configuration, database triggers, RLS, or audit-log persistence.

## Findings and follow-up

- **Confirmed automated failure:** Update the dependency map in `tests/dashboard.test.mjs` for the Human Resources page's `@/lib/auth/rights-authorization` import, then rerun the dashboard suite. No runtime application failure was demonstrated by this harness error.
- **Coverage gaps:** Direct end-to-end login/logout, password reset and first-login setup were not executed. The user's general UI report is recorded as **Reported Pass**, not independently verified per case.
- **Database validation:** Run the customer active-child delete restriction, soft-delete/restore audit behavior, and relevant RLS checks against an approved isolated QA database before claiming live database regression coverage.
- Record any future runtime failures with the tested build, role/right fixture, exact steps, expected/actual result, and sanitized evidence. Keep credentials and recovery links out of reports.
