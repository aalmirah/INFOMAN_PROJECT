# [S3-SM-04] Sprint 3 Velocity & Sprint 4 Risk Register

- **Issue:** #122
- **Sprint:** Sprint 3
- **Author / Scrum Master:** `@aalmirah`
- **Date:** December 9, 2026
- **Status Snapshot:** Pre-Sprint 3 Closeout (before `#122` and `#123` close)

---

## 1. Sprint 3 Completion Rate & Velocity Summary

Since `INFOMAN_PROJECT` tracks sprint scope by discrete GitHub Issues rather than abstract story points, Sprint 3 velocity is measured by **planned issues completed** across all five functional tracks (Scrum Master, Database, Development, UI/UX, and QA/Testing).

### Velocity Breakdown by Role

| Track / Role | Assignee | Planned Issues | Done | In Progress | Todo | Completion Rate | Notes |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **Scrum Master (SM)** | `@aalmirah` | 5 | 3 | 0 | 2 | **60.0%** | `#119`, `#120`, `#121` Done; `#122` (this report) & `#123` (Retro) pending |
| **Database (DBA)** | `@richlagrada-oss` | 6 | 6 | 0 | 0 | **100.0%** | All schema views, constraints, demo data & indexes (`#133`–`#138`) Done |
| **Development (DEV)** | `@chelceeguibang3` | 8 | 7 | 0 | 1 | **87.5%** | `#125`–`#130`, `#132` Done; `#131` (`S3-DEV-07` Job Timeline UI) in Todo |
| **UI / UX Design (UIX)** | `@danieladrew` | 5 | 3 | 1 | 1 | **60.0%** | `#145`–`#147` Done; `#148` (`S3-UIX-04`) In Progress; `#149` (`S3-UIX-05`) Todo |
| **QA & Testing (TST)** | `@miahb-18` | 6 | 2 | 0 | 4 | **33.3%** | `#139`–`#140` Done; `#141`–`#144` queued behind final feature merges |
| **Total Sprint 3** | **All Team** | **30** | **21** | **1** | **8** | **70.0%** | *Becomes 22/30 (73.3%) once `#122` is merged* |

### Key Velocity Takeaways
- **Current Velocity:** **21 completed issues** (22 upon merging `#122`) out of **30 planned issues** (**70.0%** current completion rate).
- **Strong Backend & Core CRUD Throughput:** DBA (`100%`) and DEV (`87.5%`) delivered nearly all database migrations, role-based access rules, and core HR CRUD modules on schedule.
- **Late-Sprint QA & Polish Tail:** Most remaining open items (`#131`, `#141`–`#144`, `#148`–`#149`) are downstream verification, regression testing, and final UI review tasks that depended on core DEV PRs landing first.

---

## 2. Sprint 4 Risk Register, Dependencies & Technical Debt

| Risk ID | Category | Risk / Dependency Description | Likelihood | Impact | Mitigation Plan Ahead of Sprint 4 | Owner |
| :--- | :--- | :--- | :---: | :---: | :--- | :--- |
| **R-01** | **Carryover / Scope** | **QA & Remaining Feature Tail (`#131`, `#141`–`#144`, `#149`):** Four QA test tickets (`S3-TST-03` to `S3-TST-06`), `S3-DEV-07` (`#131`), and `S3-UIX-05` (`#149`) remain open near sprint end and could spill into Sprint 4. | High | High | Prioritize merging `#131` and closing `S3-TST-03`–`S3-TST-06` before Sprint 3 Review (`#123`); explicitly log any unclosed items as Sprint 4 carryover during Sprint 4 Planning. | `@aalmirah`, `@chelceeguibang3`, `@miahb-18` |
| **R-02** | **Cross-Role Dependency** | **Sequential Testing Bottleneck:** QA (`@miahb-18`) and UIX usability review (`@danieladrew`) depend on DEV features and hi-fi handoff (`#148`) being merged first, compressing testing windows at the end of the sprint. | High | Medium | Enforce incremental PR merges earlier in Sprint 4 and pair test-case drafting with active DEV branches so QA does not wait until the final days. | `@aalmirah`, `@miahb-18`, `@danieladrew` |
| **R-03** | **UI / Responsiveness** | **Cross-Viewport Consistency on Dense HR Tables:** Desktop wireframes were approved early to unblock DEV, while mobile/tablet adjustments (`#235`, `#237`) arrived later; dense tables (Job History, Employee List) risk layout overflow on smaller screens. | Medium | Medium | Include responsive breakpoint checks (mobile, tablet, desktop) as a mandatory acceptance criterion in `S3-UIX-05` (`#149`) and all Sprint 4 UI tickets. | `@danieladrew`, `@chelceeguibang3` |
| **R-04** | **Technical Debt / Tooling** | **Next.js Security Advisory CLI Prompt & Worktree Env Setup:** Local `next` (`16.4.3`) triggers interactive upgrade prompts (`16.5.0` available) that stall dev/test commands, and isolated `git worktree` reviews fail unless `.env.local` is copied. | Medium | Low | Standardize upgrading Next.js to `>=16.5.0` in a dedicated dependency maintenance PR and document `.env.local` worktree setup in contributor notes. | `@chelceeguibang3`, `@aalmirah` |
| **R-05** | **Data Integrity** | **Shared Supabase Test Environment Pollution:** Manual testing across `User`, `Admin`, and `Superadmin` roles can create duplicate records or trigger unique constraint errors (`010_jobhistory_active_effective_date.sql`) if testers create multiple records. | Low | Medium | Enforce the single-record reuse rule during manual QA and periodically reset/re-seed using the Sprint 3 backup/demo scripts (`S3-DBA-05`, `S3-DBA-06`). | `@miahb-18`, `@richlagrada-oss` |

---

## 3. Pre-Sprint 4 Action Checklist

- [ ] Close out remaining Sprint 3 critical-path items (`#131`, `#148`, `#149`, and `#141`–`#144`) or formally carry them over at Sprint 4 kickoff.
- [ ] Complete **S3-SM-05 (`#123`)** Sprint 3 Review & Retrospective Report once final sprint closeout numbers are locked.
- [ ] Schedule a dependency-patching task in Sprint 4 to resolve the Next.js `16.4.3 -> 16.5.0` security advisory cleanly across all branches.