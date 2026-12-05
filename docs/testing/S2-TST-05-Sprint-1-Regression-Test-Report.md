# S2-TST-05 — Sprint 1 Regression Test Report

## Test execution context

- **Issue:** [#90 — Regression test of Sprint 1](https://github.com/aalmirah/INFOMAN_PROJECT/issues/90)
- **Prepared:** 2026-12-06
- **Code baseline:** `origin/main` at `caf0a29`
- **QA environment/accounts:** Not provided
- **Tester report:** Tester reports that the UI and expected developer behavior are working. This is recorded as a general reported result, not independently reproduced here; no build, account fixtures, case-by-case outcomes, or sanitized evidence were supplied.
- **Test-data safety:** Use only approved synthetic/QA accounts. Do not include passwords, reset URLs, session cookies, tokens, or real user data in this report or evidence.

## Result definitions

- **Pass (automated):** Existing automated test passed. These suites use mocked authentication/database responses and do not replace live QA validation.
- **Reported Pass:** Tester reports the UI and expected behavior worked, without enough details to reproduce each case independently.
- **Not Run:** No case-specific live result was supplied and no matching automated assertion exists.
- **Blocked:** A required account, environment, or external service is unavailable.

## Regression scope and results

| ID | Sprint 1 regression area | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| S1-REG-01 | Approved user login and authenticated session | Approved, active, unblocked users can access protected pages; unauthenticated or denied sessions cannot. | Dashboard context redirect and protected API authorization checks passed in `dashboard.test.mjs` and `protected-api.test.mjs`. These do not exercise a live login or Supabase session. | Reported Pass; no case-specific steps or evidence supplied. |
| S1-REG-02 | Logout, refresh, and protected-route access | Signing out or losing authorization prevents access to protected content; refreshed pages re-check authorization. | No direct logout/session-cookie UI test was run. Dashboard authorization checks passed in the existing mocked suite. | Reported Pass generally; logout/refresh sequence not documented separately. |
| S1-REG-03 | Password reset and password setup | Valid recovery flow permits a password update; invalid or expired links and unauthorized setup are rejected safely. | No direct password-reset or set-password automated flow was included in the targeted suites. | Reported Pass generally; reset-link and password-change cases were not documented separately. |
| S1-REG-04 | User Management access, visibility, and account actions | Only eligible Admins/Superadmins can manage accounts; block/unblock and status changes are reflected correctly. | `user-management-account-actions.test.mjs` and `user-management-visibility.test.mjs` passed. | Reported Pass; account roles/status fixtures and individual results not supplied. |
| S1-REG-05 | Superadmin protections | Admin/User access is limited appropriately; self-management and last-active-Superadmin protections are enforced. | `protected-api.test.mjs`, `rights-authorization.test.mjs`, and `rights-management.test.mjs` passed, including denial and Superadmin guard cases. | Reported Pass generally; live role-restricted account checks were not independently run. |

## Automated execution record

Command run against `origin/main` commit `caf0a29`:

```powershell
node --test tests\dashboard.test.mjs tests\protected-api.test.mjs tests\user-management-account-actions.test.mjs tests\user-management-visibility.test.mjs tests\rights-authorization.test.mjs tests\rights-management.test.mjs
```

**Result: Pass — 49 tests passed, 0 failed.**

The suites cover mocked dashboard/session authorization, protected API denial, User Management role and account actions, rights authorization, and Superadmin protections. They do not prove real Supabase session handling, authentication email delivery, database/RLS behavior, or live restricted-account enforcement.

## Defects and coverage gaps

- **Automated regression defects:** None observed in the selected suites.
- **Tester-reported UI defects:** None reported; the tester reports expected behavior is working.
- **Coverage gap:** The targeted automated suites do not directly exercise login, logout, password reset, or first-login password setup end to end.
- **Live validation gap:** No QA build, approved test accounts, or live Supabase/email-provider environment was supplied. The reported UI result cannot be independently reproduced from the available evidence.

Before marking live regression as independently verified, record the tested build, account role/status fixture, each case's actual result, and sanitized evidence. Keep credentials and recovery links out of screenshots and reports.
