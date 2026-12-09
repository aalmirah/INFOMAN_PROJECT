# Sprint 4 Mid-Sprint Check & Impediment Log (`S4-SM-02`)

**Project:** HOPE Inc. ERP (`aalmirah/INFOMAN_PROJECT`)  
**Sprint:** Sprint 4 (Mid-Sprint / Transition to Week 8)  
**Issue:** #202  
**Scrum Master:** Almirah Baraguir Abdul (`@aalmirah`)  

---

## 1. Week 7 Progress Check Across Roles

- **Scrum Master (`aalmirah`):**
  - Completed Sprint 4 planning notes and populated the `INFOMAN_PROJECT - Sprint 4` board with all 30 tasks (`S4-SM-01`).
  - Conducting mid-sprint check-in, impediment tracking, and Week 8 priority adjustments (`S4-SM-02`).
- **DB Admin (`richlagrada-oss`):**
  - Submitted `[S4-DBA-01] Add sales line amounts and totals` (PR #239) with point-in-time `PRICEHIST` line amount views, transaction total views, and `T-001`–`T-004` verification logic (`db/scripts/verify.js`).
  - Downstream DB tasks (`S4-DBA-02` payment balance view, `S4-DBA-03` report queries, `S4-DBA-04` audit log query) are lined up to unblock Week 8 feature work.
- **Developer (`chelceeguibang3`):**
  - Progressed on Sales list and New Sale header (`S4-DEV-01` / PR #236), including auto-generated transaction numbers (`TR000125`, `TR000126`), reservation release/reuse on cancel/reopen, and role-based visibility (`Superadmin`, `Admin`, `User`).
  - Next in line: `S4-DEV-02` (Sale details line items and historical price lookup) once `S4-DBA-01` is verified/merged.
- **UI/UX Designer (`danieladrew`):**
  - Completed wireframes and hi-fi handoff artifacts (`S4-UIX-01`–`04`, including PRs `#235` and `#237`).
  - Follow-up UI/UX handoff details and remaining screens (`S4-UIX-02`/`03` refinements) are being coordinated cleanly without overwriting active feature code.
- **Tester (`miahb-18`):**
  - Preparing test coverage for sales transactions and price-as-of-date (`S4-TST-01`) alongside PR verification reviews (`#239`).

---

## 2. Impediment & Blocker Log

| ID | Category | Impediment / Risk Description | Affected Role(s) | Status & Mitigation / Owner |
| :--- | :--- | :--- | :--- | :--- |
| `IMP-01` | **Environment / DB Verification** | Local/PR test environment lacked a configured `psql` executable / live HOPE DB connection when running `db/scripts/verify.js` on PR #239. | `DB Admin`, `Tester`, `Scrum Master` | **Active Mitigation:** Audit SQL/migration changes and run `db/scripts/verify.js` against a local or Supabase Postgres instance before merging `S4-DBA-01`. |
| `IMP-02` | **Design → Dev Sync** | UI/UX PRs (`#235`, `#237`) and developer implementation diverged in timing/workflow, risking unintended visual overrides or follow-up detail gaps. | `UI/UX Designer`, `Developer`, `Scrum Master` | **Mitigated:** Reconcile only intended UI refinements onto `main` while protecting working feature logic and RBAC/audit checks; route extra UI details via new follow-up PRs off `main`. |
| `IMP-03` | **Framework / Security Upgrade** | Next.js `16.4.3` triggered a build-time security advisory, while upgrading to `16.5.1` could introduce regressions if mixed into active feature PRs. | `Developer`, `Scrum Master` | **Mitigated:** Keep the Next.js `16.5.1` upgrade isolated on a separate local branch/worktree until core Sprint 4 PRs are merged and stable. |
| `IMP-04` | **Dependency Ordering** | Downstream dev tasks (`S4-DEV-02` through `S4-DEV-08`) depend on `S4-DBA-01`–`05` and `S4-UIX-01`–`04` landing on time. | `DB Admin`, `Developer`, `Tester` | **Tracked:** Prioritize `S4-DBA-01` verification first, then sequence `S4-DBA-02`/`03` and `S4-DEV-02`/`03` early in Week 8. |

---

## 3. Week 8 Priority & Scope Adjustments

1. **Unblock Core Sales & Pricing First (`S4-DBA-01` $\rightarrow$ `S4-DEV-02` $\rightarrow$ `S4-TST-01`):** Complete verification of PR #239 (`S4-DBA-01`) and finalize `S4-DEV-01` / `S4-DEV-02` so line-item pricing and totals are solid before building payments, balances, and reports.
2. **Keep PRs Focused & Isolated:** Keep Next.js `16.5.1` off feature branches, submit any extra UI/UX details as clean follow-up PRs branched from `main`, and ensure every PR links its Sprint 4 issue and is placed on `INFOMAN_PROJECT - Sprint 4`.
3. **Protect RBAC, Audit Stamps & Delete Rules:** Maintain role-based visibility (`Superadmin`/`Admin` vs. `User`), audit stamping, and soft-delete/foreign-key checks across Sales, Payments, Balances, Reports, and Audit Logs (`S4-DEV-03`–`08`, `S4-DBA-05`).