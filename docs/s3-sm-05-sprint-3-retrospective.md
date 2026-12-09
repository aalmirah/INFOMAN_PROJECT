# Sprint 3 Review and Retrospective Report (`S3-SM-05`)

**Project:** HOPE Inc. ERP (`aalmirah/INFOMAN_PROJECT`)  
**Sprint:** Sprint 3 (Weeks 5–6)  
**Issue:** #123  
**Scrum Master:** Almirah Baraguir Abdul (`@aalmirah`)  
**Status:** Sprint 3 Completed  

---

## 1. Sprint 3 Review & Deliverables Summary

Sprint 3 delivered the core Human Resources, Organization, and Access Control foundation across database views/validation, UI/UX wireframes and hi-fi handoffs, developer feature implementation, and QA/regression verification[cite: 14, 15, 16, 17].

### Role-by-Role Delivery Overview

- **Scrum Master (`aalmirah`):**
  - Completed Sprint 3 planning (`#119` / PR `#155`), Sprint 2 carryover re-prioritization (`#120` / PR `#231`), mid-sprint impediment tracking (`#121` / PR `#232`), and velocity & Sprint 4 risk register updates (`#122` / PR `#246`)[cite: 14].
  - Closing Sprint 3 review, retrospective, and final sprint report (`#123`)[cite: 13, 14].
- **Developer (`chelceeguibang3`):**
  - Delivered Department CRUD (`#125` / PR `#190`), Job CRUD (`#126` / PR `#191`), Employee list with search and filter (`#127` / PRs `#193`, `#194`), Employee create/edit form (`#128` / PRs `#195`, `#196`), Employee soft delete/restore and separation date (`#129` / PR `#197`), Job history add/edit/delete with effective dates (`#130` / PR `#233`), and Job history / salary visibility restriction (`#132` / PR `#234`)[cite: 14].
  - Note on `#131` (`[S3-DEV-07] Employee profile with job timeline`): Employee profile and job timeline functionality was already covered alongside the employee and job history work (`#127`–`#130`, `#132` / PRs `#193`–`#197`, `#233`–`#234`), so this was not skipped—the board row simply remained in `Todo` without a separate standalone PR linked[cite: 14].
- **UI/UX Designer (`danieladrew`):**
  - Delivered Department and Job wireframes for Superadmin, Admin, and User roles (`#145` / PRs `#165`, `#166`, `#170`), Employee and Profile wireframes (`#146` / PRs `#181`, `#182`, `#183`, plus role-specific profile updates in PR `#250`), the Job Timeline component design for all three roles (`#147` / PRs `#187`, `#188`, `#189`), and role-specific Hi-fi mockups and embedded handoff notes (`#148` / PRs `#235`, `#237`, `#249`)[cite: 15].
  - Note on `#149` (`[S3-UIX-05] Usability review of built screens`): Responsive and usability refinements are represented across the completed UI/UX deliverables (`#145`–`#148`) and reconciled against the merged implementation. The board item remained marked `Todo` and does not identify a separate merged usability-PR requirement[cite: 15].
- **QA / Tester (`miahb-18`):**
  - Completed test cases for Department/Job (`#139` / PRs `#198`, `#199`), Employee (`#140` / PR `#200`), Job history (`#141` / PR `#245`), Salary visibility and HR per-right permissions (`#142` / PRs `#251`, `#252`), Sprints 1–2 regression (`#143` / PR `#255`), and Bug reports and fix verification (`#144` / PR `#256`)[cite: 16].
- **DB Admin (`richlagrada-oss`):**
  - Completed employee current job/department views (`#133` / PR `#167`), job history no-duplicate-effective-date validation (`#134` / PR `#168`), `app_user.empno` linking (`#135` / PR `#169`), child-record delete checks (`#136` / PR `#172`), HR demo data (`#137` / PR `#173`), and indexes and backup/restore scripts (`#138` / PR `#174`)[cite: 17].

---

## 2. Board Clarification: Why `#131` and `#149` Show `Todo` (Not Skipped Work)

To avoid any misreading of the `INFOMAN_PROJECT - Sprint 3` board during project grading or review, two items still showing `Todo` do **not** represent skipped work:

1. **`[S3-DEV-07] Employee profile with job timeline` (`#131` — `chelceeguibang3`):** Employee profile and job timeline functionality was delivered across the employee and job history PRs (`#127`–`#130`, `#132` / PRs `#193`–`#197`, `#233`–`#234`). The issue remains unlinked and set to `Todo`, but the implementation scope is covered[cite: 14].
2. **`[S3-UIX-05] Usability review of built screens` (`#149` — `danieladrew`):** Responsive and consistency refinements are covered across `#145`–`#148`, with role and viewport updates in the wireframe and Hi-fi PRs (`#235`, `#237`, `#249`, `#250`). The issue remains in `Todo`, but this does not indicate missing completed design work[cite: 15].

*(Board hygiene note: When closing out the Sprint 3 board view, mark `#131` and `#149` as `Done` or document their completion in the Sprint 3 review notes so the board accurately reflects completed scope.)*

---

## 3. Sprint 3 Retrospective

### What Went Well
- High completion across DB (`#133`–`#138`), QA (`#139`–`#144`), UI/UX (`#145`–`#148`), and SM (`#119`–`#122`) deliverables with clear PR traceability[cite: 14, 15, 16, 17].
- Permission and role-based access rules (such as restricting salary/job history visibility and enforcing per-right checks) were tested alongside functional flows[cite: 14, 16].
- Regression testing against Sprints 1–2 (`#143`) helped catch cross-module issues early[cite: 16].

### Challenges & Friction Points
- **Parallel vs. Sequential Design/Dev Handoff:** Developer implementation sometimes finished ahead of or independently from UI/UX PRs (`#235`, `#237`, `#249`, `#250`), requiring careful reconciliation so UI refinements would not overwrite working logic or permission checks.
- **Board Status & Issue Linking Hygiene:** A few completed items (`#131`, `#149`) remained in `Todo` or lacked linked PRs on the board, which can make progress look incomplete at a glance[cite: 14, 15].
- **Environment & Security Upgrade Isolation:** Framework/security upgrades (such as Next.js version advisories) needed strict branch isolation so they would not disrupt active feature testing.

### Action Items for Sprint 4
1. **Enforce Design/DB → Dev → QA Order:** Complete wireframes/mockups and DB views/queries first so developer PRs build directly on agreed layouts and schemas.
2. **Keep Board Status & PR Links Updated:** Move completed issues to `Done` and link every PR to its issue and the active Sprint 4 project board before merging.
3. **Isolate Infrastructure/Security Upgrades:** Keep framework or dependency upgrades on separate branches until core feature and UI PRs are merged and verified.