# Sprint 2 Usability Review: Customer and Product Screens

- **GitHub Issue:** #96 — `[S2-UIX-05] Usability review of built screens`
- **Sprint:** 2
- **Review date:** 2026-12-06
- **Review basis:** Repository source, Sprint 2 wireframes, access/query specifications, and UI tests.

## Scope and Verification Limits

The only `index.html` in the repository is [the wireframe landing page](wireframes/index.html). It shows promotional Customer and Product cards and authentication dialogs; it does not contain the built Customer/Product tables or Admin/User role rendering. The built screens are [Customer Management](../app/customers/page.tsx) and [Product Management](../app/products/page.tsx), implemented by the corresponding list components and API routes.

The Student Guide is not present in the workspace, so the review cannot verify conformance to Sections 3.3 and 3.4. The available role/data baseline is [S2-DBA-06](../docs/sprint-2/dba-specs/S2-DBA-06-queries.md), alongside the S2-UIX-02, S2-UIX-03, and S2-UIX-04 HTML files. The wireframe HTML pages were opened in the browser for visual inspection; the live application and runtime UI tests were not verified in this pass.

## Verification Checklist

### Customer Screen

- [x] Built screen has search, customer table, and permission-gated Add action.
- [x] Admin/Superadmin get status filters/counts and Status/Stamp columns; the API selects management rows and returns `showAdminColumns`.
- [x] User defaults to active records and receives no status/stamp fields or status filters.
- [x] Add, Edit, and Delete are independently controlled by returned rights. The Actions column appears when Edit or Delete is granted; Restore additionally requires admin columns and Delete permission.


### Product Screen

- [x] Built screen has search, product table, and Add action controlled by `products.add`.
- [x] Admin/Superadmin get status filters/counts and Status/Stamp columns; User gets active products without these fields or filters.
- [x] Edit and Delete controls use their respective rights; Restore is limited to admin-column views and Delete permission.
- [x] Prices is available as a read action; Price History mutation controls use separate price rights.
- [x] Product UI tests cover Admin columns and a User five-column list; add separate User Price History coverage.

### Admin vs. User Role Differences

| Screen | Admin / Superadmin | User | Verification |
|---|---|---|---|
| Customers | Customer fields plus Status and Stamp; status filters; Add/Edit/Delete/Restore according to rights and row state. | Customer fields only; active rows; no status filters or audit columns; Add/Edit/Delete only when granted, no Restore. | List/API behavior matches the role-filtered access specification. |
| Products | Product fields plus Status and Stamp; status filters; Add/Edit/Delete/Restore according to rights and row state. | Product fields only; active rows; no status filters or audit columns; Add/Edit/Delete only when granted. Prices remains a read entry point. | List/API behavior matches the role-filtered access specification. |
| Price History | Status and Stamp fields and active/inactive/all filtering; mutations depend on price rights. | Wireframe removes status/audit columns and status filters. | Built UI/API currently do not follow the User wireframe; see Finding 1. |

## Screen-by-Screen Wireframe Findings

### `s2-uix-03-customer-management-hifi.html`

- The Admin table says `ACCOUNT / EMAIL / ROLE`, but the form and sample rows represent customer number, customer name, address, and payment terms. The fixture further stores address in an `email` property and payment terms in `role`. This is a domain-model mismatch, not just a label choice. Use the same customer fields in Admin and User views, then keep Status/Stamp as the Admin-only columns. See the [Admin and User role frames](wireframes/s2-uix-03-customer-management-hifi.html#L369).
- The User table appropriately omits status filters and Status/Stamp. Add Customer is still shown; the mockup does not indicate which Add/Edit/Delete actions depend on assigned rights.
- At mobile width the Customer table becomes two-column cards and hides table headers. User cards have explicit pseudo-labels, but the base Superadmin table has seven customer columns while the generic mobile labels assume the six-column Admin `ACCOUNT / EMAIL / ROLE / STATUS / STAMP / ACTIONS` layout. Its labels shift from Pay Terms onward. Set per-role `data-label` values for every card cell instead of relying on shared positional labels. See the [mobile label rules](wireframes/s2-uix-03-customer-management-hifi.html#L218).
- The mobile card treatment keeps long audit stamps in a narrow cell. Give Stamp and row actions full-width treatment or otherwise validate wrapping at the target width.

### `s2-uix-03-product-management-hifi.html`

- The role transformation correctly removes Status/Stamp columns and product status filters for User, and removes Price History status filters and Status/Stamp columns. However, the User history path renders `selectedProduct.prices` without filtering inactive records; those rows would be shown without a status label. Filter to active history for User in line with the access specification, or explicitly define another approved behavior and show the distinction. See the [role transformation](wireframes/s2-uix-03-product-management-hifi.html#L570) and [User history rendering](wireframes/s2-uix-03-product-management-hifi.html#L648).
- Product Add, Edit, Delete, and Price History action controls are rendered for each role without permission-state variants. Add examples for denied individual rights and make the display contract explicit; do not imply that role alone grants every action.
- The page uses a 920px minimum-width product table on desktop and converts rows to cards on small frames. The Price History modal has its own responsive card treatment. Keep the responsive labels and action grouping consistent between the product table and nested history table.

### `s2-uix-02-product-price-history-admin.html`

- Admin receives product Status/Stamp columns, product status tabs, and Price History Active/Inactive/All tabs plus Status/Stamp. These are consistent with the management-view specification.
- The product table has an 850px minimum width and the history table 650px; both scroll horizontally. The 760px breakpoint turns navigation into a horizontal scroller, while the history controls stack only below 420px. Test the 421-760px range: controls can remain cramped while the navigation and tables independently scroll. Consider wrapping or stacking the toolbar earlier and label the table scroll affordance.
- Add/Edit Product are shown as in-page wireframe sections reached by scrolling, while Price History and delete confirmations use dialogs. Use one interaction pattern or make the different presentation intentional and clear.
- Delete confirmation text is generic. Include the selected product/price identifier in the message so users can verify the target before committing.

### `s2-uix-02-product-price-history-super-admin.html`

- Superadmin has the same product and Price History columns, status filters, and mutation affordances as Admin, with User Management added to navigation. This matches the shared management data model.
- In the product table, the History action is a button but Edit and Delete are blank `<span>` placeholders, unlike the Admin file’s buttons. They are not keyboard-operable and have no accessible names. Replace them with real buttons and row-specific accessible labels, or remove them if Superadmin is intentionally read-only. The rest of the Superadmin Price History rows use buttons, so this is also internally inconsistent.
- The same 850px/650px table widths and 760px/420px responsive breakpoints as the Admin file apply; carry the Admin toolbar and scroll improvements into this variant as well.

### `s2-uix-02-product-price-history-user.html`

- The product list correctly omits status tabs and Status/Stamp columns; the User Price History view also omits its status filter and audit columns. This is the clearest role separation in the UIX-02 set.
- The User product table still has an 850px minimum width despite having only five columns, so it requires substantial horizontal scrolling on a narrow screen. Reduce its minimum width or use the compact/card layout already used by the S2-UIX-03 mockup.
- Add Product, Product Edit/Delete, and Add Price are presented without examples of rights-denied states. Tie each affordance to the relevant permission or annotate which User rights are assumed. The Price History table has an empty `<tbody>` with no empty-state message; add copy and a next step when there are no prices.
- Delete confirmation dialogs are included for Product and Price. Keep destructive action wording specific to the selected record and preserve a clearly secondary Cancel action.

### `s2-uix-04-ui-empty_error_confirm-delete_admin.html`

- Admin empty Product state says “No products yet” and explains how to add one. The Customer state only says there are no records, despite Add Customer being available. Give both states parallel, actionable copy.
- The filtered Customer state says “Clear filters” while Product says “Reset search.” Standardize the action label and make it accurately describe whether status filters, search text, or both will be cleared.
- The error alert says to check the network and try again but offers only Dismiss. Add a Retry action when safe, or clarify that retry means resubmitting the form. Keep dismiss available but visually secondary.
- Validation uses `aria-invalid` and `aria-describedby`; preserve this association and ensure the visible error remains adjacent to the field at narrow widths. Delete/Restore confirmation uses a shared dialog with Cancel before the primary action, and dynamically names the action/record; retain this useful pattern.
- The showcase has a long stack of device frames and supporting-state sections. Keep frame labels, section headings, and app headings visually distinct so reviewers can tell showcase chrome from the actual screen. Align its 4px component corners with the 6px User state treatment in the companion file.

### `s2-uix-04-ui-empty_error_confirm-delete_user.html`

- The User Product and Customer empty frames include Active/Inactive/All status filters and default to All, despite the User list contract being active-only with no status metadata. Remove those controls and show only active records; mirror the same correction in the User filtered-state cards if those filters remain in the showcase.
- Add Customer/Product and row Edit/Delete controls appear without per-right states. Show the controls only for granted rights and include one denied state for review. The User file has no delete-confirmation dialog or restore examples; since UIX-02 shows User Delete controls, either add the User Delete confirmation state and omit Restore, or document and enforce a policy that Users cannot delete.
- The Customer and Product filtered-state actions use different labels (“Clear filters” and “Reset search”); standardize them with the Admin variant. The connection alert likewise instructs the User to retry without a retry control.
- User empty-state copy includes an Add next step, which is clearer than the Admin Customer copy. The empty-state panel is also shorter than the Admin panel; use shared spacing and typography tokens unless the different dimensions are intentional for the narrower content.

## Findings and Developer Fix Items

### High

1. **User Price History exposes inactive records and audit metadata.** The User API path verifies that the product is active, but the history query still selects every matching `pricehist` row, including `is_deleted` and `stamp`. The shared dialog renders Status/Stamp and status filters for Users. The Product HIFI User transformation removes those filters and columns. Use the active-history read surface for Users, return only permitted fields, and render the User-specific columns/actions. Add an API and UI regression test. Evidence: [Price History API](../app/api/products/%5Bprodcode%5D/prices/route.ts#L150), [shared dialog table](../components/products/price-history-dialog.tsx#L420), [User wireframe transformation](wireframes/s2-uix-03-product-management-hifi.html#L568), [role-filtered query specification](../docs/sprint-2/dba-specs/S2-DBA-06-queries.md#L61).

2. **Form choices and identifiers can be rejected by persistence.** Customer UI/API payment-term validation accepts `COD`, `30D`, and `45D`, while the seeded catalogue includes other terms. Product UI/API units are hard-coded to five values while the database lookup includes more. The form examples/tests also use Customer/Product code formats that differ from the documented schema format. Load active lookup values for the forms and align client/API validation, placeholders, and tests with the database contract. Evidence: [Customer form validation](../components/customers/customer-list.tsx#L5), [Customer API fields](../app/api/customers/route.ts#L12), [Product unit list](../components/products/product-list.tsx#L6), [Product API role/data selection](../app/api/products/route.ts#L148), [validation migration](../db/migrations/hope/007_customer_product_validation.sql).

### Medium

3. **Admin Customer wireframe disagrees with the built Customer domain.** The HIFI Admin table labels columns `ACCOUNT / EMAIL / ROLE`, while the built screen and the User wireframe use Customer No., Customer Name, Address, and Pay Terms. Confirm whether the Admin mockup is intended to show customer records or user accounts, then make the Admin/User designs consistent. Evidence: [HIFI Admin table](wireframes/s2-uix-03-customer-management-hifi.html#L369), [User Customer table](wireframes/s2-uix-03-customer-management-hifi.html#L398), [built Customer columns](../components/customers/customer-list.tsx#L360).

4. **Customer role coverage is incomplete in UI tests.** Product UI tests assert the User column set, but the Customer UI test file does not show a corresponding User rendering case. Add a User case covering active-only rows, hidden Status/Stamp/filter controls, and rights-dependent actions; include Admin checks for Restore and per-right button visibility. Evidence: [Customer UI tests](../tests/customer-list-ui.test.mjs), [Product UI tests](../tests/product-list-ui.test.mjs#L82).

5. **Customer and Product headings are duplicated.** `ModulePage` renders the module title and each list component renders it again. Keep one page-level heading to improve hierarchy and reclaim space above the table. Evidence: [module heading](../components/dashboard/module-page.tsx#L37), [Customer heading](../components/customers/customer-list.tsx#L305), [Product heading](../components/products/product-list.tsx#L313).

6. **User status filters and mutation states diverge across the handoff files.** UIX-04 User frames expose Active/Inactive/All controls; UIX-02/03 User list frames hide them. Several role files also show mutation controls without per-right states, and UIX-04 User has no Delete confirmation despite UIX-02 showing Delete. Establish one role/right matrix and apply it consistently to all files.

7. **Responsive and component styling varies between the S2 handoffs.** UIX-02 relies on wide horizontally scrolling tables, UIX-03 adds responsive cards, and UIX-04 uses separate state-card dimensions and corner radii. Confirm the intended device behavior and normalize spacing, control sizing, labels, and border-radius tokens where these files represent the same built screens.

## Follow-up Checklist

- [ ] Make User Price History API and UI agree with the User wireframe and access specification.
- [ ] Resolve the Admin Customer column discrepancy.
- [ ] Align customer payment terms, product units, code formats, and form validation with database constraints.
- [ ] Add Customer User and User Price History role/permission UI tests.
- [ ] Correct the Admin Customer field model and Superadmin non-interactive action placeholders.
- [ ] Remove User status filters from UIX-04, align User Price History filtering, and add User Delete confirmation coverage if Delete is permitted.
- [ ] Align empty/no-match copy, retry guidance, responsive table behavior, and spacing across the named S2 handoff files.
- [ ] Obtain Student Guide Sections 3.3 and 3.4 and complete the requirements comparison.
- [ ] Review the live built pages at desktop and mobile sizes before marking the usability review complete.
