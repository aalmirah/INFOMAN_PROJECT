# Sprint 4 Planning Notes & Board Alignment (`S4-SM-01`)

**Project:** HOPE Inc. ERP (`aalmirah/INFOMAN_PROJECT`)  
**Sprint:** Sprint 4 (Weeks 7–8)  
**Issue:** #201  
**Scrum Master:** Almirah Baraguir Abdul (`@aalmirah`)  

---

## 1. Sprint 4 Goals

1. **Sales Transaction & Line-Item Management:** Deliver the Sales List with live search, New Sale header with auto-numbered transaction reservation, and Sale Details line items with point-in-time pricing (`PRICEHIST` as of `salesDate`).
2. **Payments & Derived Balances:** Support recording official receipt (`ORNo`) payments against transactions and dynamically compute transaction and customer balances (`Total - Payments`).
3. **Reporting Suite & Export:** Deliver all seven read-only reports (Product Master List, Active Employees, All Employees, Employee Job History, Top Customers, Top Products, Top Sales) with date range and `Top N` filters, per-report RBAC rights, and Print / Save as PDF support.
4. **Soft Delete, Audit Trail & Release Readiness:** Enforce soft delete/restore (`Status` and `Stamp`) and server-side RBAC on Sales/Sale Details, deliver the Superadmin Audit Log viewer, verify database delete constraints and clean migration rebuilds, and complete full end-to-end and regression sign-off.

---

## 2. Board Setup Summary (`INFOMAN_PROJECT - Sprint 4`)

- Created the **Sprint 4** project board (`INFOMAN_PROJECT - Sprint 4`) and populated all **30 Sprint 4 tasks** across all five roles (`Developer`, `DB Admin`, `Tester`, `UI/UX Designer`, and `Scrum Master`).
- Standardized every board item with `[Task ID] Task Title`, role assignment, due sprint day (Days 1–10 across Weeks 7–8), acceptance checklists, and explicit task dependencies.

---

## 3. Team Roles & Sprint 4 Task Breakdown

### Developer (`Chelcee` — 8 Tasks)
| Task ID | Task | Due Day | Dependencies |
| :--- | :--- | :---: | :--- |
| `S4-DEV-01` | Sales list with search and New Sale header (auto-numbered transaction, customer and salesperson drop-downs) | Day 3 | `S4-SM-01`, `S4-UIX-01` |
| `S4-DEV-02` | Sale details: add, edit and delete line items (product, quantity); auto-fill unit price from price history as of sales date | Day 5 | `S4-DEV-01`, `S4-DBA-01`, `S4-UIX-01` |
| `S4-DEV-03` | Record payment against a transaction | Day 6 | `S4-DEV-01`, `S4-DBA-02`, `S4-UIX-02` |
| `S4-DEV-04` | Reports module, part 1: Product Master List, Active Employees, All Employees, Employee Job History (per-report rights, Print / Save as PDF) | Day 6 | `S4-DBA-03`, `S4-UIX-03`, `S4-UIX-04` |
| `S4-DEV-05` | Reports module, part 2: Top Customers, Top Products, Top Sales (date range, Top N, per-report rights, Print / Save as PDF) | Day 7 | `S4-DBA-03`, `S4-UIX-03`, `S4-UIX-04` |
| `S4-DEV-06` | Balance view per transaction and customer | Day 7 | `S4-DEV-02`, `S4-DEV-03`, `S4-DBA-02`, `S4-UIX-02` |
| `S4-DEV-07` | Sales soft delete and restore with status and stamp; Sale and Sale Detail rights enforced | Day 8 | `S4-DEV-02`, `S4-DEV-03`, `S4-DBA-05` |
| `S4-DEV-08` | Audit log viewer for superadmin | Day 9 | `S4-DBA-04`, `S4-UIX-03`, `S4-UIX-04` |

### DB Admin (`Rich Anne` — 6 Tasks)
| Task ID | Task | Due Day | Dependencies |
| :--- | :--- | :---: | :--- |
| `S4-DBA-01` | Query: sales totals and line amounts | Day 2 | `S4-SM-01` |
| `S4-DBA-02` | Payment balance view | Day 4 | `S4-DBA-01` |
| `S4-DBA-03` | Report queries: master list, active/all employees, employee job history, Top Customers/Products/Sales (date range, Top N) | Day 5 | `S4-DBA-01` |
| `S4-DBA-04` | Audit log query with filters | Day 6 | `S4-SM-01` |
| `S4-DBA-05` | Verify delete rules for sales with details or payments | Day 7 | `S4-DBA-01`, `S4-DBA-02` |
| `S4-DBA-06` | Final DB review: rebuild from migrations, backup, docs | Day 9 | `S4-DBA-01`–`05`, `S4-DEV-07`, `S4-DEV-08` |

### Tester (`Miah Bless` — 6 Tasks)
| Task ID | Task | Due Day | Dependencies |
| :--- | :--- | :---: | :--- |
| `S4-TST-01` | Test cases: sales transaction and price-as-of-date | Day 5 | `S4-DBA-01`, `S4-DEV-01`, `S4-DEV-02` |
| `S4-TST-02` | Payment and balance tests | Day 7 | `S4-DBA-02`, `S4-DEV-03`, `S4-DEV-06` |
| `S4-TST-03` | Report tests: all seven reports (date range, Top N, per-report rights, Print / Save as PDF) | Day 8 | `S4-DBA-03`, `S4-DEV-04`, `S4-DEV-05` |
| `S4-TST-04` | End-to-end test: register, approve, assign rights, login, sell, pay, run reports | Day 8 | `S4-DEV-01`–`08` |
| `S4-TST-05` | Full regression across all modules | Day 9 | `S4-TST-01`–`04`, `S4-UIX-05` |
| `S4-TST-06` | Final test sign-off report | Day 9 | `S4-TST-04`, `S4-TST-05`, `S4-DBA-06` |

### UI/UX Designer (5 Tasks)
| Task ID | Task | Due Day | Dependencies |
| :--- | :--- | :---: | :--- |
| `S4-UIX-01` | Wireframes: sales entry and line items | Day 2 | `S4-SM-01` |
| `S4-UIX-02` | Wireframes: payment and balance screens | Day 3 | `S4-UIX-01` |
| `S4-UIX-03` | Report screens (7 reports, filters, Print / Save as PDF) and audit-viewer design | Day 4 | `S4-SM-01` |
| `S4-UIX-04` | Hi-fi mockups and handoff notes | Day 5 | `S4-UIX-01`, `S4-UIX-02`, `S4-UIX-03` |
| `S4-UIX-05` | Final UI consistency and usability pass | Day 9 | `S4-DEV-01`–`08`, `S4-UIX-04` |

### Scrum Master (`Almirah` — 5 Tasks)
| Task ID | Task | Due Day | Dependencies |
| :--- | :--- | :---: | :--- |
| `S4-SM-01` | Sprint 4 planning notes and board | Day 1 | None |
| `S4-SM-02` | Mid-sprint check and impediment log | Day 5 | `S4-SM-01` |
| `S4-SM-03` | Release checklist and demo script | Day 8 | `S4-SM-02`, `S4-TST-04` |
| `S4-SM-04` | Collect final peer evaluations | Day 9 | `S4-SM-03` |
| `S4-SM-05` | Final review, retrospective and project report | Day 10 | `S4-SM-03`, `S4-SM-04`, `S4-TST-06`, `S4-DBA-06` |

---

## 4. Dependency Pipeline & Execution Alignment

To prevent downstream blocking during Weeks 7 and 8, the team aligned on a strict **Design/DB $\rightarrow$ Dev $\rightarrow$ QA** handoff flow:

1. **Week 7 (Days 1–5) — Core Sales, DB Views & UI Handoff:**
   - `S4-UIX-01`–`04` and `S4-DBA-01`–`03` unblock `S4-DEV-01` (Sales List & Header) and `S4-DEV-02` (Sale Details & historical price lookup).
   - `S4-TST-01` validates sales transactions and price-as-of-date rules immediately after `S4-DEV-02` lands.
2. **Week 8 (Days 6–8) — Payments, Balances, Reports & Soft Delete:**
   - `S4-DBA-02` unblocks `S4-DEV-03` (Payments) and `S4-DEV-06` (Balances), followed by `S4-TST-02`.
   - `S4-DBA-03` and `S4-UIX-03`/`04` unblock `S4-DEV-04` and `S4-DEV-05` (all 7 reports), followed by `S4-TST-03`.
   - `S4-DBA-05` verifies delete constraints ahead of `S4-DEV-07` (Sales soft delete/restore and permission checks).
3. **Week 8 (Days 8–10) — Audit Log, E2E/Regression & Final Sign-Off:**
   - `S4-DBA-04` unblocks `S4-DEV-08` (Superadmin Audit Log viewer).
   - `S4-TST-04` (E2E) and `S4-TST-05` (full regression) feed into `S4-DBA-06`, `S4-TST-06`, `S4-SM-03`, `S4-SM-04`, and `S4-SM-05`.

---

## 5. Definitions of Done & Team Norms
- **PR Review & Local Verification:** PRs require local checkout/testing (`git fetch origin pull/<PR>/head:pr-<PR>`) and verification of the Tester/Reviewer checklist before merging into `main`.
- **RBAC & Audit Integrity:** Regular `User` views show active records only without `Status` or `Stamp`; `Admin` and `Superadmin` retain status/stamp visibility and restore controls, with all permissions enforced on both UI and API/DB layers.