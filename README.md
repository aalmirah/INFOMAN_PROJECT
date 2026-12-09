# HOPE Inc. Enterprise Resource Planning (ERP) System

An integrated, role-based web application developed for **HOPE Inc.** to centralize and streamline core business operations across Human Resources, Customer & Product Management, and Enterprise Administration.

---

## 1. Project Overview & Description

**HOPE Inc. ERP (`INFOMAN_PROJECT`)** is a full-stack enterprise web application built using **Next.js, React, TypeScript, Tailwind CSS, and Supabase (PostgreSQL)**. Designed with strict relational database integrity and centralized role-based access control (`User`, `Admin`, and `Superadmin`), the system replaces fragmented manual record-keeping with a unified, responsive, and auditable web platform.

---

## 2. Purpose & Academic Context

* **Organizational Purpose:** To provide HOPE Inc. with a reliable, secure, and scalable internal management portal that enforces data validation rules, maintains historical employment and pricing records, and restricts sensitive operations based on organizational roles.
* **Academic Context:** Developed in partial fulfillment of the requirements for **Information Management / Application Development** at **New Era University** (A.Y. 2026–2027), demonstrating practical application of relational database modeling, stored constraints, Agile/Scrum project management, and modern full-stack web engineering.

---

## 3. Core System Features & Modules

### Human Resources (HR) Management
* **Department & Job Management:** Full CRUD operations with active/inactive lifecycle filtering, search functionality, and child-record deletion safeguards.
* **Employee Directory & Profiles:** Centralized employee records linked to system user accounts, complete with search, multi-criteria filtering, soft-delete/restore workflows, and separation tracking.
* **Job History & Compensation Tracking:** Chronological tracking of promotions, transfers, and effective dates—enforced at the database level to prevent duplicate active assignments—paired with granular permission-based salary visibility.

### Core Business & Inventory Operations
* **Customer Management:** Unified directory for managing client profiles, contact records, and account statuses.
* **Product & Price History Management:** Product catalog administration with historical price tracking (`current-price-as-of-date` validation) to preserve accurate audit trails.

### Security, Governance & Auditability
* **Centralized Role-Based Access Control (RBAC):** Granular module-level and action-level permissions separating standard users, administrators, and superadministrators.
* **Actor-Aware Database Mutations:** Automated attribution of create, update, and soft-delete actions to authenticated user profiles.

---

## 4. Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Next.js (App Router), React, TypeScript, Tailwind CSS |
| **Backend & API** | Next.js Route Handlers, Server-Side Authorization Middleware |
| **Database & Auth** | PostgreSQL via Supabase, Custom SQL Migrations, Partial Unique Indexes |
| **Testing & QA** | Automated Unit/API/UI Test Suites, Manual Role-Based Verification |
| **Design & Collaboration** | Figma (Wireframes & High-Fidelity Prototypes), GitHub Projects (Scrum) |

---

## 5. Project Team & Credits

This system was architected, designed, developed, and tested by the following student development team:

| Role | Team Member | GitHub Handle | Key Responsibilities |
| :--- | :--- | :--- | :--- |
| **Scrum Master & Project Lead** | Almirah Abdul | `@aalmirah` | Sprint planning, backlog & velocity tracking, risk management, PR & dependency coordination |
| **Full-Stack Developer** | Chelcee Guibang-Guibang | `@chelceeguibang3` | Core CRUD modules, API route handlers, RBAC enforcement, frontend integration |
| **Database Administrator (DBA)** | Rich Anne Lagrada | `@richlagrada-oss` | PostgreSQL schema design, SQL migrations, views, indexing, constraints, demo & backup scripts |
| **UI/UX Designer** | Daniela Drew Granada | `@danieladrew` | Low-fidelity wireframes, high-fidelity responsive mockups, component specs, usability reviews |
| **Quality Assurance (QA) & Tester** | Miah Bless Penoliar | `@miahb-18` | Test plan design, automated & manual test execution, regression testing, bug reporting |

---

## 6. Local Setup & Installation

1. **Clone the repository:**
   ```bash
   git clone [https://github.com/aalmirah/INFOMAN_PROJECT.git](https://github.com/aalmirah/INFOMAN_PROJECT.git)
   cd INFOMAN_PROJECT
