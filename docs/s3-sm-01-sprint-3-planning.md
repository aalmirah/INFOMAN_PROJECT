# Sprint 3 Planning Notes & Board Setup

## 1. Sprint 3 Goal & Scope
* **Sprint Objective:** Deliver core Sprint 3 modules (Department, Job, and Employee management/job history/permissions) along with matching UI/UX screens and QA test coverage.
* **In-Scope Workstreams:**
  * **Scrum Master (`aalmirah`):** Sprint 3 board setup & planning notes (`S3-SM-01`), Sprint 2 carryover re-prioritization (`S3-SM-02`), mid-sprint check/impediment log (`S3-SM-03`), velocity & Sprint 4 risk register (`S3-SM-04`), and Sprint 3 review/retrospective (`S3-SM-05`).
  * **Frontend / Dev (`chelceeguibang3`):** Department list & CRUD (`S3-DEV-01`), Job list & CRUD (`S3-DEV-02`), Employee list with search/filter (`S3-DEV-03`), Employee create/edit form (`S3-DEV-04`), Employee soft delete/restore & separation date (`S3-DEV-05`), Job history add/edit/delete promotion or transfer (`S3-DEV-06`), Employee profile with job timeline (`S3-DEV-07`), and `View Job History` permission restriction (`S3-DEV-08`).
  * **UI/UX (`danieladrew`):** Department & job wireframes (`S3-UIX-01`), employee & profile wireframes (`S3-UIX-02`), job timeline component design (`S3-UIX-03`), hi-fi mockups & handoff notes (`S3-UIX-04`), and usability review of built screens (`S3-UIX-05`).
  * **QA / Testing (`miahb-18`):** Test cases for department and job (`S3-TST-01`) and ongoing test execution/verification across Sprint 3 deliverables.
  * **DB Admin:** Schema, migration, and data validation support required by Sprint 3 endpoints and workflows.

## 2. Board & Workflow Setup
* **Project Board:** `INFOMAN_PROJECT - Sprint 3`
* **Workflow Columns:** `Todo`, `In Progress`, `In Review`, `Done`
* **Delivery Workflow:** Work off dedicated feature/doc branches, link PRs to their corresponding `S3-*` issues, verify `typecheck`/`lint`/`build` before requesting review, and move cards across columns as work progresses.

## 3. Dependencies & Sprint 2 Carryovers
* **Sprint 2 Carryovers:** Review and prioritize any unfinished Sprint 2 items (`S2-DBA-03` / PR #124 and remaining Sprint 2 QA items) via `S3-SM-02` so they do not stall Sprint 3 work.
* **Task Dependencies:**
  * Complete wireframes/mockups and database/API contracts early so frontend CRUD, profile timeline, and permission checks (`S3-DEV-01`–`S3-DEV-08`) can build cleanly.
  * Align test cases (`S3-TST-01`+) and usability review (`S3-UIX-05`) with completed screens and PRs.

## 4. Definition of Done & Key Risks
* **Definition of Done:** Scope implemented per acceptance criteria, linked PR reviewed and passing checks, no unresolved merge conflicts, and issue/board status updated.
* **Key Risks & Mitigations:**
  * Merge conflicts or unvalidated DB changes carrying over from Sprint 2—resolve conflicts and validate schema/queries early.
  * Permission edge cases (`View Job History` / role access) and timeline/separation-date logic—verify early with targeted test cases.
