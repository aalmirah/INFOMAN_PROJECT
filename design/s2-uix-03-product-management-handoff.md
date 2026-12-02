# S2-UIX-03: Product Management Handoff

## Deliverable

- Prototype: [Product Management high-fidelity mockup](wireframes/s2-uix-03-product-management-hifi.html).
- Open the HTML directly in a modern browser. The prototype uses local, illustrative data; changes are held in memory and reset on refresh. Google Fonts are optional; the page falls back to sans-serif if unavailable.
- The role selector previews SUPERADMIN, ADMIN, and USER layouts. It is not authentication or authorization. Enforce all permissions on the server.
- Non-product sidebar links are visual placeholders. Product and price forms, filters, search, role preview, and delete confirmations demonstrate interaction states only.

## Color Tokens

| Token | Hex | Role |
| --- | --- | --- |
| `--black` | `#000000` | Primary text, dark hover, contrast on accent surfaces |
| `--pink` | `#FCAFC1` | Accent actions, inactive state, focus ring, profile mark |
| `--teal` | `#3D7584` | Primary buttons, brand mark, links, selected details |
| `--light-teal` | `#89B8BF` | Active navigation and status surfaces |
| `--white` | `#FFFFFF` | Surfaces and text on primary teal |
| `--surface` | `#F8F8F8` | Canvas, table headers, hover surfaces |
| `--line` | `#E2E2E2` | Borders, dividers, segmented track |
| `--muted` | `#4F4F4F` | Secondary labels and metadata |

- White on primary teal: approximately 5.15:1. Black on pink: 12.04:1. Black on light teal: 9.67:1. Retest any new pairing against WCAG contrast requirements.
- Pink and light teal carry supporting emphasis, not meaning alone: every status also has a text label. Do not use white text on pink or light teal.

## Typography And Spacing

| Element | Font | Weight | Size / line height |
| --- | --- | --- | --- |
| Page title | Space Grotesk | 700 | 28px / 1.2 |
| Dialog title | Space Grotesk | 700 | 21px / 1.25 |
| Section title | Space Grotesk | 700 | 17px / inherited 1.5 |
| Body and form fields | DM Sans | 400 | 14px / 1.5 |
| Buttons and product names | DM Sans | 700 | 14px / 1.5 |
| Metadata and badges | DM Sans | 400-700 | 12px / 1.5 |
| Table headers | DM Sans | 700 | 11px / 1.5 |

- Base spacing uses 4px increments: 4, 8, 12, 16, 24, 28, and 36px. Desktop page padding is 36px; dialog padding is 24px; table cell padding is 16px.
- Standard controls and table containers use a 6px radius; dialogs use 8px. Borders are 1px `--line`, with teal for primary controls and pink for accent controls.
- For production, retain the project's 12px minimum text size and 44px minimum interactive hit targets; the compact prototype rows and 11px labels are visual references, not final accessibility targets.

## Components And States

| Component | Specification |
| --- | --- |
| Primary button | Teal background and border, white 700-weight label; hover changes to black; used for Add Product, Add Price, and Save. |
| Secondary button | White background, neutral border, black label; hover uses light surface with teal border; used for Cancel and row actions. |
| Accent button | Pink background and border with black label; black border on hover; used for confirmed deletion. Treat confirmation text and labels as essential, not color alone. |
| Disabled | Native `disabled`, reduced opacity and no pointer interaction; preserve label and dimensions. Verify contrast of any production disabled styling. |
| Focus | Visible 3px pink outline with 2px offset on buttons, links, inputs, and selects. |
| Status and role | Active uses light teal, inactive uses pink; both use black labels. Role is presented by a labeled select for preview. |
| Product table | Seven columns for ADMIN/SUPERADMIN; USER preview hides Status and Stamp and displays five. Tables scroll horizontally instead of clipping actions. Search and status filters include an explicit no-results state. |
| Price History | Title includes the selected product code, with description and unit metadata below. Active/Inactive/All filters sit beside Add Price; the table shows effective date, unit price, status, stamp, and edit/delete actions. P-001 (Industrial Widget A, pcs) is seeded with two active price records; other products show the empty state. |
| Dialogs | Native `<dialog>` with labeled title, close control, Cancel, and primary action. Escape closes the active dialog; native modal focus management returns focus when its trigger remains available. |
| Forms | Persistent labels, required product code/description/unit, unique product code, date, and non-negative price. Validation must also run on the server. |

## Responsive Layout

| Viewport | Behavior |
| --- | --- |
| Desktop, above 1024px | Full-width 68px top bar; 208px sidebar below it; 36px page padding; filter and search share a row; the product table remains horizontally scrollable. |
| Tablet, 601-1024px | 200px sidebar; 24px page padding; toolbar wraps when needed; product and price rows use organized cards. |
| Mobile, 375-600px | Stacked layout with 16px page padding; status filters and search are easy to tap; product and price rows use single-column cards; dialogs fit the viewport without horizontal scrolling. |

The mobile drawer closes on outside click or Escape and returns focus to the menu button on Escape. Respect `prefers-reduced-motion` and preserve readable labels and visible focus.

## Integration Notes

- Replace the in-memory arrays with API data and server-validated mutations. The prototype's latest-active-date calculation is illustrative and does not implement effective-date, timezone, or overlapping-price business rules.
- Define the production authorization matrix with the backend; the preview exposes actions to demonstrate states and must not be used as a permission check.
- Connect delete confirmation to the approved delete or soft-delete behavior, handle failures, and announce success or errors. Ensure focus is restored to a stable control after a row or dialog trigger is removed.
- Seed fixtures include SuperAdmin 1 / superadmin1@hope.com, SuperAdmin 2 / superadmin2@hope.com, Admin 1 / admin1@hope.com, Admin 2 / admin2@hope.com, and User 1 / user1@hope.com.
- Add production loading, empty, error, pagination, and retry states; provide accessible sorting if introduced. The mockup demonstrates a no-results state and empty history for products without price records.
- Validate keyboard navigation, screen-reader announcements, focus restoration, contrast, and actual touch-target sizes across supported browsers before release.