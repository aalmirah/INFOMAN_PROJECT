# S4-TST-01B — Historical Price as of Sales Date Test Cases

## Execution context

- **Issue:** [#220 — Test cases: sales transaction and price-as-of-date](https://github.com/aalmirah/INFOMAN_PROJECT/issues/220)
- **Code baseline:** `origin/main` at `51514bb`
- **Related rule:** [S2-DBA-02 — Current price as of a date](../s2-dba-02-current-price-as-of-date.md)
- **Prepared:** 2026-12-10
- **QA environment/database:** Not provided; no `psql` or Docker executable is available in this environment.
- **Tester report:** Tester reports that expected Sales UI outcomes appeared. Recorded as **Manual Pass (tester-reported)**; no build, specific product/date examples, role/account fixtures, or sanitized evidence was supplied.
- **Test-data safety:** Use synthetic products, effective prices, and sales only. Do not include real customer/employee data or credentials in evidence.

## Price resolution rule

For each active sales-detail line, `unitPrice` is the latest **non-deleted** `pricehist` row for that product with `effdate <= sales.salesdate`. The lookup uses the Sale's Sales Date, not today's date. A price effective on the Sales Date is eligible; a later price is not. If the latest eligible row is soft-deleted, use the preceding eligible active price. If no eligible active price exists, the price and related line/sale total are unavailable (`NULL`), not silently zero.

## Test cases

| ID | Preconditions and steps | Expected result | Automated evidence | Manual result |
| --- | --- | --- | --- | --- |
| PRICE-ASOF-001 | Create historical active prices for one product on dates before, on, and after the Sale Date. Add the product to a Sale dated exactly on one effective date. | The price with `effdate` equal to the Sale Date is selected. | **Automated Pass (mock/static)** — Sales Detail API test checks product options are resolved for the Sale Date; migration test asserts `history.effdate <= sale.salesdate`. It does not execute the live SQL routine. | **Manual Pass (tester-reported)** — no specific date/price evidence supplied. |
| PRICE-ASOF-002 | Add a later effective price after the Sale Date, then inspect/reload the older Sale and compare with a Sale dated on/after the new price date. | The older Sale retains the price effective on its own Sales Date; the later price is used only for the later Sale. Editing current catalog pricing does not rewrite a historical line price. | **Automated Pass (partial)** — migration SQL assertion checks the Sale Date predicate; test fixtures/UI/API exercise a returned historical unit price. No live database comparison was run. | **Manual Pass (tester-reported)** — no build or example values supplied. |
| PRICE-ASOF-003 | Soft-delete the most recent price effective on or before the Sale Date while retaining an earlier active price. | The deleted price is ignored; the earlier eligible active price is selected. | **Automated Pass (SQL-script assertions available, not executed)** — `tests\s2-dba-02-price-as-of-date.sql` includes this case by expecting P-004 to resolve to 8.00 after the 9.00 row is soft-deleted. The script creates its own temporary lookup function, so it demonstrates the documented rule, not the deployed application routine. | Not independently verified live. |
| PRICE-ASOF-004 | Use a product whose first active price becomes effective after the Sale Date, then attempt to add it to the older Sale. | No eligible price is returned; the UI/API clearly marks the price/line and total unavailable and does not treat the item as free. | **Automated Pass** — Sales Detail API/UI tests cover missing historical price and unavailable line/sale total. Uses mocked responses. | **Manual Pass (tester-reported)** — no case-specific evidence supplied. |
| PRICE-ASOF-005 | Use a product with only soft-deleted price history on or before the Sale Date. | No eligible price exists; result remains unavailable/NULL. | **Automated Pass (SQL-script assertions available, not executed)** — the DBA sample script expects NULL when the only row is deleted. The script's SQL has not been executed in this session. | Not independently verified live. |
| PRICE-ASOF-006 | Add multiple active Sale Detail products with known historical prices and quantities; include a soft-deleted detail row. Verify each line and the Sale Total. | Each active line uses its own product's Sale-Date price; line totals and Sale Total sum active lines only. Example in DBA sample: 10 × 13.75 + 2 × 48.50 = 234.50; deleted detail line is excluded. | **Automated Pass (mock/static)** — Sales Detail tests cover active totals, zero/missing price behavior, and SQL text asserts multiplication by historical unit price. The SQL sample's arithmetic block is not executed here. | **Manual Pass (tester-reported)** — no sanitized test data/results supplied. |

## Automated execution record

Command run against `origin/main` commit `51514bb`:

```powershell
node --test tests\sales-details-api.test.mjs tests\sales-details-ui.test.mjs
```

**Result: Pass — 27 tests passed, 0 failed.**

The suites use mocked API responses/database RPCs and inspect the migration source. `tests\s2-dba-02-price-as-of-date.sql` is a rollback-only sample SQL test, but it was **Not Run** because neither `psql` nor Docker is available here and no QA database connection was provided. The script defines a temporary `latest_unit_price` function itself; passing it would validate the sample rule, not independently execute the deployed migration/RPC.

## Findings and follow-up

- No application defect was reported by the tester for the observed UI outcomes.
- The manual UI outcome is **tester-reported**; no build, exact Sales Date/effective-date scenario, or sanitized evidence was supplied.
- Execute the SQL cases and compare actual application API/UI results against an isolated QA database with synthetic historical prices, including exact-date boundary, future-effective row, deleted-latest fallback, and no eligible price.
- Confirm saved historical Sales Detail behavior after a new price is added: the intended rule is resolution as of the Sale Date, without retroactively repricing completed historical sales.
