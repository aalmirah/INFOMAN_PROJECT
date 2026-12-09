# Sprint 4 Release Checklist & Demo Script (`S4-SM-03`)

**Project:** HOPE Inc. ERP (`aalmirah/INFOMAN_PROJECT`)  
**Sprint:** Sprint 4 (Final Release & Demo Prep)  
**Issue:** #203  
**Scrum Master:** Almirah Baraguir Abdul (`@aalmirah`)  

---

## 1. Release Readiness Checklist

### Database & Migrations (`S4-DBA-01` – `S4-DBA-06`)
- [ ] Sales totals and line-item amount views/queries (`S4-DBA-01`) verified with point-in-time historical pricing (`PRICEHIST` as of sale date) and incomplete total handling.
- [ ] Payment and derived balance views/queries (`S4-DBA-02`) verified against transactions and customer balances.
- [ ] All seven report queries (`S4-DBA-03`) verified with date range and `Top N` filtering.
- [ ] Audit log query and filter parameters (`S4-DBA-04`) verified for superadmin inspection.
- [ ] Delete constraints and rules (`S4-DBA-05`) verified for sales with line items or payments.
- [ ] Clean rebuild from migrations, backup/restore verification, and DB documentation (`S4-DBA-06`) completed without regressions.

### Core Modules, RBAC & Audit Integrity (`S4-DEV-01` – `S4-DEV-08`, `S4-UIX-01` – `S4-UIX-05`)
- [ ] Sales list search and New Sale header (`S4-DEV-01`) working with auto-generated transaction numbers and clean cancel/reopen reservation handling.
- [ ] Sale details line items (`S4-DEV-02`) support add, edit, and delete with automatic historical price lookup as of `salesDate`.
- [ ] Payment recording (`S4-DEV-03`) and per-transaction / per-customer balance views (`S4-DEV-06`) calculate accurately (`Total - Payments`).
- [ ] All seven read-only reports (`S4-DEV-04`, `S4-DEV-05`) render accurately with per-report access rights and **Print / Save as PDF** support.
- [ ] Soft delete and restore (`S4-DEV-07`) update `Status` and `Stamp` properly and enforce Sale / Sale Detail permissions.
- [ ] Superadmin Audit Log viewer (`S4-DEV-08`) displays tracked changes and filterable history cleanly.
- [ ] UI/UX consistency and responsive behavior (`S4-UIX-01` – `S4-UIX-05`) verified across desktop, tablet, and mobile viewports.
- [ ] Role-based access control (RBAC) confirmed across `Superadmin`, `Admin`, and `User` (including `Status`/`Stamp` visibility and restricted views/actions).

### QA, Branch & Release Hygiene (`S4-TST-01` – `S4-TST-06`, `S4-SM-01` – `S4-SM-03`)
- [ ] Feature test cases (`S4-TST-01`, `S4-TST-02`, `S4-TST-03`) passed.
- [ ] Full end-to-end flow (`S4-TST-04`), full regression (`S4-TST-05`), and final test sign-off report (`S4-TST-06`) completed.
- [ ] All Sprint 4 PRs are merged into `main`, linked to their Sprint 4 issues, and placed on `INFOMAN_PROJECT - Sprint 4`.
- [ ] Separate/experimental branches (such as framework security upgrades) are kept isolated unless explicitly scheduled for release.

---

## 2. Sprint 4 Demo Script

### Demo Roles & Accounts to Prepare
- **Superadmin:** Full system access, audit log viewer, status/stamp visibility, and soft-delete/restore controls.
- **Admin:** Operational/management access to sales, payments, balances, soft-delete/restore, and permitted reports.
- **User:** Standard user view showing active records only without `Status`/`Stamp` or restricted admin/superadmin controls.

### Walkthrough Flow

1. **Authentication & Role Access (`Superadmin`, `Admin`, `User`)**
   - Sign in and show how navigation, permissions, and record visibility (`Status`/`Stamp`) adapt by role.
   - Highlight how restricted actions and audit/admin views are protected.

2. **Sales Transaction Header & Line Items (`S4-DEV-01`, `S4-DEV-02`)**
   - Open the **Sales** list, use live search/filtering, and start a **New Sale** to show auto-generated transaction numbering and clean cancel/reopen behavior.
   - Add, edit, and remove line items, demonstrating automatic unit-price lookup from price history as of the sale date and live line/transaction totals.

3. **Payments & Balances (`S4-DEV-03`, `S4-DEV-06`)**
   - Record a payment against a sale transaction and show the updated transaction balance and customer balance.

4. **Soft Delete, Restore & Audit Log (`S4-DEV-07`, `S4-DEV-08`)**
   - Perform a soft delete and restore on a sale record, verifying `Status` and `Stamp` updates and delete rules for records with details/payments.
   - Switch to **Superadmin** and open the **Audit Log** viewer to show recorded activity and filters.

5. **Reports & Print / Save as PDF (`S4-DEV-04`, `S4-DEV-05`)**
   - Walk through the master/employee/job-history reports and top customer/product/sales reports.
   - Demonstrate date range and `Top N` filters, per-report access rights, and **Print / Save as PDF**.

---

## 3. Team Demo Flow & Responsibilities (To Confirm with Team)

- **Demo Flow & Pacing:** Confirm exact order of walkthrough steps and screen-share transitions before presentation day.
- **Speaker / Presenter Assignments:**
  - *Intro & Sprint Overview:* `[Confirm with Scrum Master]`
  - *Database & Query Highlights:* `[Confirm with DB Admin]`
  - *UI/UX & Layout Highlights:* `[Confirm with UI/UX Designer]`
  - *End-to-End App Walkthrough (Sales, Payments, Balances, Audit Log, Reports):* `[Confirm with Developer]`
  - *QA / Test Coverage Summary:* `[Confirm with Tester]`