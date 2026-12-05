@"
# Sprint 2 Review and Retrospective Report (S2-SM-05)

- **Issue:** #71 (`[S2-SM-05] Sprint 2 review and retrospective report`)
- **Date:** December 6, 2026

## 1. Sprint 2 Review (Completed Deliverables)
- **Database & Queries:** Added and updated Sprint 2 database specs, schema/migration work, and query/view definitions.
- **Auth, Users & Permissions:** Implemented user management, RBAC permission updates, and account email/outbox logic.
- **Business Logic & Timezone Rules:** Aligned active price checks with ``Asia/Manila`` local date rules while keeping stored timestamps in UTC.
- **UI/UX & Testing:** Completed UI/UX artifacts/reviews and added automated tests covering API protection, rights management, account flows, and visibility.

## 2. Team Retrospective
### What Went Well
- Steady teamwork across database, application logic, UI/UX, and testing tasks.
- Clearer review flow through branches and pull requests.

### What to Improve
- Align ``.env`` database connection settings and date/timezone rules earlier in the sprint so testing is not delayed.
- Keep sprint wrap-up documentation and PRs tracked cleanly on their intended branches.

## 3. Wrap-Up & Action Items
- [ ] Complete all checklist items on Issue #71.
- [ ] Post the Sprint 2 review and retrospective summary comment on Issue #71.
- [ ] Set the Issue #71 board status to **Done** and close the issue.
- [ ] Keep Sprint 3 branch work isolated until ready for its own PR.

## Status
Sprint 2 review and retrospective report prepared for S2-SM-05.
"@ | Out-File -FilePath "docs\s2-sm-05-review-retrospective.md" -Encoding utf8