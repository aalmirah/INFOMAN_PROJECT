# Mid-Sprint Check & Impediment Log (`S3-SM-03`)

**Issue:** `#121` — `[S3-SM-03] Mid-sprint check and impediment log`  
**Board:** `INFOMAN_PROJECT - Sprint 3`  
**Status:** Mid-Sprint Check Completed  

---

## 1. Mid-Sprint Progress Snapshot by Owner

* **`aalmirah` (Scrum Master):**
  * `Done`: `[S3-SM-01] Sprint 3 Planning Notes & Board Setup` (`#119`, PR `#155`)
  * `In Progress`: `[S3-SM-02] Re-prioritize any Sprint 2 carryover` (`#120`, PR `#231`)
  * `Todo`: `[S3-SM-03] Mid-sprint check and impediment log` (`#121`), `[S3-SM-04] Update velocity and Sprint 4 risk register` (`#122`), `[S3-SM-05] Sprint 3 review and retrospective report` (`#123`)
* **`chelceeeguibang3` (Developer):**
  * `Done`: `#125` (PR `#190`), `#126` (PR `#191`), `#127` (PRs `#193`, `#194`), `#128` (PRs `#195`, `#196`), `#129` (PR `#197`)
  * `Todo`: `[S3-DEV-06] Job history: add, edit and delete promotion or transfer (effective dat...` (`#130`), `[S3-DEV-07] Employee profile with job timeline` (`#131`), `[S3-DEV-08] Restrict job history and salary visibility with the View Job History right` (`#132`)
* **`danieladrew` (UI/UX):**
  * `Done`: `#145` (PRs `#165`, `#166`, `#170`), `#146` (PRs `#181`, `#182`, `#183`), `#147` (PRs `#187`, `#188`, `#189`)
  * `Todo`: `[S3-UIX-04] Hi-fi mockups and handoff notes` (`#148`), `[S3-UIX-05] Usability review of built screens` (`#149`)
* **`miahb-18` (QA / Tester):**
  * `Done`: `[S3-TST-01] Test cases: department and job` (`#139`, PRs `#198`, `#199`)
  * `In Progress`: `[S3-TST-02] Test cases: employee` (`#140`, PR `#200`)
  * `Todo`: `#141` (Job history tests), `#142` (Salary visibility and HR per-right permission tests), `#143` (Regression test of Sprints 1-2), `#144` (Bug reports and fix verification)
* **`richlagrada-oss` (DBA):**
  * `Done`: `[S3-DBA-01] Views/queries: employee current job and department` (`#133`, PR `#167`), `[S3-DBA-02] Job history validation (no duplicate effective dates)` (`#134`, PR `#168`)

---

## 2. Impediment & Bottleneck Log

| ID | Area / Item | Impediment / Workflow Risk | Owner | Target Resolution / Next Action | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `IMP-01` | Carryover PR `#231` (`#120`) | Carryover PR `#231` is still `In Progress` while mid-sprint check (`#121`) is starting. | `aalmirah` | Confirm merge/review status of PR `#231` so Sprint 3 SM items (`#121`–`#123`) stay on schedule. | Open |
| `IMP-02` | Job History Chain (`#130`, `#131`, `#132`, `#141`, `#142`) | Downstream job history/profile/permission tasks and test cases (`#130`–`#132`, `#141`–`#142`) are still in `Todo` even though DBA tasks `#133`–`#134` are `Done`. | `chelceeeguibang3`, `miahb-18` | Start `#130` first as the base for `#131` and `#132`, and align test prep for `#141`–`#142`. | Open |
| `IMP-03` | UI Handoff & Usability (`#148`, `#149`) | Wireframes `#145`–`#147` are `Done`, but hi-fi mockups/handoff notes (`#148`) and usability review (`#149`) are still in `Todo`. | `danieladrew` | Complete `#148` handoff notes first so frontend/UI implementation and `#149` usability review have clear specs. | Open |
| `IMP-04` | QA Queue & Active PR `#200` (`#140`–`#144`) | `#140` (PR `#200`) is `In Progress`, while `#141`–`#144` remain in `Todo` ahead of second-half Sprint 3 testing. | `miahb-18` | Move PR `#200` (`#140`) to completion/review and sequence `#141`–`#144` against completed dev/DBA PRs. | Open |

---

## 3. PR Review & Dependency Check

* **Active / Linked PRs to Watch:** PR `#231` (`#120`, `In Progress`) and PR `#200` (`#140`, `In Progress`).
* **Completed Foundations Ready to Leverage:** DBA tasks `#133`–`#134` (`Done`), wireframes `#145`–`#147` (`Done`), and core dev tasks `#125`–`#129` (`Done`).
* **Checklist Status:**
  * [x] Conducted mid-sprint check-in / status audit across board items
  * [x] Recorded active impediments, owners, and target resolution steps
  * [x] Tracked PR review status and workflow bottlenecks