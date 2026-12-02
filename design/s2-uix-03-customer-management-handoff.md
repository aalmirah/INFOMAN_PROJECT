# S2-UIX-03: Customer Management Handoff

## Deliverable

- Prototype: [Customer Management high-fidelity mockup](wireframes/s2-uix-03-customer-management-hifi.html).
- Open the HTML directly in a modern browser. Customer records are illustrative and stored in memory only; changes reset on refresh. Google Fonts fall back to sans-serif when unavailable.
- The mockup displays a fixed SUPERADMIN badge. It does not authenticate users or enforce permissions. Sidebar links outside this mockup are visual placeholders.

## Color Tokens

| Token | Hex | Role |
| --- | --- | --- |
| `--black` | `#000000` | Primary text and dark hover |
| `--pink` | `#FCAFC1` | Accent actions, inactive status, focus ring |
| `--teal` | `#3D7584` | Sidebar, primary actions, selected filters, customer codes |
| `--light-teal` | `#89B8BF` | Active navigation, role badge, and active status surfaces |
| `--white` | `#FFFFFF` | Surfaces and text on teal |
| `--surface` | `#F7F9FA` | Canvas, table headers, hover surfaces |
| `--line` | `#E8EFF1` | Borders, dividers, segmented track |
| `--muted` | `#000000` | Secondary labels and metadata |

White on teal is approximately 5.15:1; black on pink is 12.04:1; black on light teal is 9.67:1. Keep text labels on statuses and recheck contrast for new combinations.

## Typography And Spacing

| Element | Font | Weight | Size / line height |
| --- | --- | --- | --- |
| Page title | Space Grotesk | 700 | 28px / 1.2 |
| Dialog title | Space Grotesk | 700 | 21px / 1.25 |
| Section title | Space Grotesk | 700 | 17px / inherited 1.5 |
| Body and form fields | DM Sans | 400 | 14px / 1.5 |
| Buttons and customer names | DM Sans | 700 | 14px / 1.5 |
| Metadata and badges | DM Sans | 400-700 | 12px / 1.5 |
| Table headers | DM Sans | 700 | 11px / 1.5 |

- Spacing follows a 4px base: 4, 8, 12, 16, 24, 28, and 36px. Desktop page padding is 36px; dialog padding is 24px; table cell padding is 16px.
- Controls and table containers use 6px radius; dialogs use 8px. Default borders are 1px `--line`.
- Production should use the project's minimum 12px text and 44px interactive hit targets; compact prototype controls and 11px labels are visual references.

## Components And States

| Component | Specification |
| --- | --- |
| Primary button | Teal background and border with white 700-weight label; hover changes to black. |
| Secondary button | White background, neutral border, black label; hover uses light surface with teal border. |
| Accent button | Pink background and border, black label; black border on hover. Used after delete confirmation. |
| Disabled | Native `disabled`, reduced opacity and no pointer interaction; preserve label and dimensions. |
| Focus | Visible 3px pink outline with 2px offset on buttons, links, inputs, and selects. |
| Status | Active uses light teal and inactive uses pink; both include black text labels. |
| Customer table | Customer number, name, address, payment terms, status, stamp, and Edit/Delete actions. Status filters sit directly beside search. |
| Customer form | Add/Edit fields: Customer No., Customer Name, Address, and Payment Terms. The wide primary Save/Update button sits to the left of Cancel. New customers default to Active; edits preserve existing status. Required fields and duplicate numbers are checked locally for the demo. |
| Dialog | Native `<dialog>` with labeled title, close control, Cancel, and primary action; Escape closes the active dialog. Delete requires confirmation. |
| Empty state | Search and filters show a no-results row when no customer matches. |

## Responsive Layout

| Viewport | Behavior |
| --- | --- |
| Desktop, above 1024px | 248px sidebar; 36px page padding; filters and search are adjacent and right-aligned; table scrolls horizontally. |
| Tablet, 701-1024px | 200px sidebar; 24px page padding; filters and search remain adjacent. |
| Mobile, 700px and below | Sidebar stacks above the page with horizontally scrollable navigation; page padding is 16px; heading stacks and dialog fits the viewport. |
| Narrow mobile, 600px and below | Filters and search remain on one row inside a horizontally scrollable toolbar. |

Keep horizontally scrollable controls and table content accessible by keyboard and touch, and preserve visible focus.

## Integration Notes

- Replace demo arrays with API data and server-validated mutations. The static role badge is illustrative; define and enforce the real authorization matrix on the server.
- Confirm whether delete is soft or permanent, handle failures, and restore focus to a stable control after a row or dialog trigger is removed.
- Add production loading, empty, error, pagination, and retry states. Verify keyboard navigation, screen-reader announcements, contrast, and actual touch targets before release.