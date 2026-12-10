# [S4-SM-05] Sprint 4 Final Review, Retrospective & Project Report

## 1. Sprint 4 Retrospective

### What Went Well
- **Database Layer Completed Early:** All six DBA tasks (`#214`–`#219`), including payment balance views, reporting queries, delete constraint verification, and final database backup/migration reviews, were completed and merged ahead of schedule.
- **Core Transaction & Reporting Flows Delivered:** Sales creation (`#206`), line-item management (`#207`), payment recording (`#208`), and both phases of the Reports module (`#209`, `#210`) were built and merged cleanly into `main`.
- **Consistent Scrum & UI/UX Cadence:** Sprint planning, mid-sprint impediment tracking, release checklists, peer evaluations, and wireframes (`#226`–`#228`) kept cross-functional handoffs organized.

### What Could Be Improved
- **Downstream QA Bottleneck:** Because dev features and UI mockups continued merging late into Sprint 4, remaining QA tickets (`#221`–`#225`) stacked up near the end of the sprint.
- **Environment & Deployment Configuration:** Production environment variables (such as `APPROVAL_EMAIL_APP_BASE_URL`) and Vercel access permissions required manual reconfiguration mid-sprint before live testing could proceed smoothly.

### Action Items
1. **Merge Remaining Dev & UI Work:** Prioritize closing `#211` (Balance view), `#212` (Soft delete/restore), `#213` (Audit log viewer), and open UI PR `#260` so QA can verify a unified production build.
2. **Execute Remaining QA & Sign-Off:** Complete payment/balance (`#221`), report (`#222`), E2E (`#223`), and full regression (`#224`) tests to finalize the test sign-off report (`#225`).
3. **Final Report Lock-In:** Update final status metrics once remaining PRs merge and lock in final submission.

---

## 2. Final Project Report — HOPE Inc. ERP

### Executive Summary
- **Project Name:** HOPE Inc. Enterprise Resource Planning (ERP) System (`INFOMAN_PROJECT`)
- **Live Production URL:** https://infoman-project-chi.vercel.app
- **Repository:** https://github.com/aalmirah/INFOMAN_PROJECT
- **Tech Stack:** Next.js, React, TypeScript, PostgreSQL (Supabase), Vercel

### Team Roles & Contributions
| Member | Role | Key Deliverables |
| :--- | :--- | :--- |
| **Almirah Baraguir Abdul** (`aalmirah`) | Scrum Master | Sprint planning (`#238`), mid-sprint check (`#262`), release checklist & demo script (`#203`/`#263`), peer evaluations (`#204`/`#264`), final review & report (`#205`) |
| **Chelcee Guibang** (`chelceeguibang3`) | Full-Stack Developer | Sales list & header (`#206`), line items (`#207`), payment recording (`#208`), Reports Part 1 & 2 (`#209`, `#210`), balance view (`#211`), soft delete/restore (`#212`), audit log viewer (`#213`) |
| **Daniela Drew** (`danieladrew`) | UI/UX Designer | Sales, payment, balance, report, and audit wireframes (`#226`–`#228`), hi-fi mockups & handoff notes (`#229`), final UI consistency pass (`#230`) |
| **Mia HB** (`miahb-18`) | QA / Test Engineer | Sales & price-as-of-date test cases (`#220`), payment/balance tests (`#221`), report tests (`#222`), E2E tests (`#223`), full regression (`#224`), final sign-off (`#225`) |
| **Rich Lagrada** (`richlagrada-oss`) | Database Administrator | Sales total queries (`#214`), payment balance view (`#215`), report queries (`#216`), audit log query (`#217`), delete rules verification (`#218`), final DB review & backup (`#219`) |

### Delivered Modules Across Sprints 1–4
- **Sprints 1–2:** Authentication & Role-Based Access Control (Superadmin, Admin, User), User Management, Customer Management, and Product Management with price-as-of-date tracking.
- **Sprint 3:** Module integration, employee profile workflows, approval email dispatch notifications, and staging deployment.
- **Sprint 4:** Sales Transactions & Line Items, Payment Recording & Customer Balances, 7-Report Analytics Suite (Product Master List, Active/All Employees, Top Customers, Top Products, Top Sales), Soft Delete/Restore, and Superadmin Audit Logging.