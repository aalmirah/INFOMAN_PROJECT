# S2-DBA-03: Customer and product validation

Migration `007_customer_product_validation.sql` adds the customer payment-term
and product-unit catalogues, validates existing module rows, and enforces the
catalogue and input rules in PostgreSQL. `npm run db:hope:migrate` wraps the
migration and its `schema_migrations` record in one transaction. Do not edit
an applied migration.

## Catalogue design

| Design | Benefits | Trade-offs |
|---|---|---|
| Fixed `CHECK (... IN (...))` list | Small and direct for a permanent list | Adding or retiring a choice requires a schema migration; display labels and dropdown ordering live in app code |
| `pay_terms` and `unit_of_measure` lookup tables (chosen) | Foreign keys validate stored values; options have labels, ordering, status, and stamp; options can be maintained without changing a check constraint | Requires the form to load active choices from the database |

Use the lookup tables because payment terms and units may change. The form
should fetch its choices from the server with:

```sql
SELECT pay_term AS value, label
FROM public.pay_terms
WHERE status = 'Active'
ORDER BY sort_order, pay_term;

SELECT unit_code AS value, label
FROM public.unit_of_measure
WHERE status = 'Active'
ORDER BY sort_order, unit_code;
```

The existing sample values remain valid: `COD`, `30D`, and `45D` are seeded
payment-term codes; `pc`, `ea`, `mtr`, `pkg`, and `ltr` are seeded unit codes.
The guide choices `Net 15`, `Net 30`, `Net 45`, `COD`, and `Prepaid` are also
seeded. `pcs`, `can`, `pair`, `meter`, `box`, `kg`, and `liter` are added as
unit choices. Legacy payment codes have labels identifying them as existing
codes. Deactivate an option with `status = 'Inactive'`; DELETE and TRUNCATE
on the lookup tables are blocked. Existing customer/product references are
preserved when an option becomes inactive, but the database rejects assigning
an inactive option to a new or changed row.

## Validation and migration safety

The migration first seeds the referenced option catalogues, then scans
`CUSTOMER`, `PRODUCT`, and `PRICEHIST` for rows that would violate the new
rules. If any row fails, the migration raises an exception listing each
offending table and key; the runner rolls the whole migration back. Correct
the reported data in a reviewed forward migration, then retry.

The new foreign keys and checks are added `NOT VALID` and explicitly
validated before the transaction commits. Customer names and product
descriptions must be non-empty and already trimmed. Customer and product
codes must match `C-###` and `P-###`, respectively; the supplied Sprint 2
sample codes follow those formats. The current schema already enforces
`CUSTOMER.custname NOT NULL`, `PRODUCT.description NOT NULL`,
`PRICEHIST.effdate NOT NULL`, and `PRICEHIST.unitprice NOT NULL CHECK
(unitprice >= 0)`; migration 007 retains those rules and its preflight
confirms existing price rows satisfy them.

The varchar widths for `CUSTOMER.payterm` and `PRODUCT.unit` are expanded so
the full guide labels can be stored. The role-filtered customer/product views
are recreated in the same migration because PostgreSQL views depend on the
column types. Existing views and data are restored atomically if any step
fails.

## Verification

Run:

```text
npm run db:hope:migrate
npm run db:hope:verify
```

`db:hope:verify` reports `PASS` for valid legacy and guide values, valid trimmed
names/descriptions, zero price, and all sample invariants. It attempts invalid
values inside savepoints, including invalid INSERTs for payment terms, units,
customer names, and prices. It prints each actual PostgreSQL SQLSTATE and error
message, and rolls back all test changes. Expected SQLSTATEs:

| Test input | SQLSTATE | Expected database rejection |
|---|---|---|
| `payterm = 'Net 99'` | `23503` | Unknown/inactive payment-term message |
| Assigning a known but Inactive payment term | `23503` | Unknown/inactive payment-term message |
| `unit = 'bananas'` | `23503` | Unknown/inactive unit message |
| Assigning a known but Inactive unit | `23503` | Unknown/inactive unit message |
| Empty/whitespace/padded customer name | `23514` | `customer_custname_trimmed_nonempty_check` |
| Empty product description | `23514` | `product_description_trimmed_nonempty_check` |
| Negative unit price | `23514` | `pricehist_unitprice_check` |
| NULL effective date | `23502` | `pricehist.effdate` is required |
| Malformed customer/product code | `23514` | `customer_custno_format_check` / `product_prodcode_format_check` |

The runner's preflight also ensures there are no existing violations before
constraints are validated. To inspect the preflight data manually, run the
matching migration predicates in the migration file; on the provided fixture,
all three tables have zero invalid rows.

## Backend error mapping

Map SQLSTATE and constraint name rather than parsing PostgreSQL's English
message. Keep the actual server message in developer logs, not in user-facing
responses.

| SQLSTATE / constraint | Friendly UI message |
|---|---|
| `23503` / `customer_payterm_fk` | “Choose a valid, active payment term.” |
| `23503` / `product_unit_fk` | “Choose a valid, active unit of measure.” |
| `23514` / `customer_custname_trimmed_nonempty_check` | “Enter a customer name without leading or trailing spaces.” |
| `23514` / `product_description_trimmed_nonempty_check` | “Enter a product description without leading or trailing spaces.” |
| `23514` / `customer_custno_format_check` | “Customer code must use C- followed by three digits.” |
| `23514` / `product_prodcode_format_check` | “Product code must use P- followed by three digits.” |
| `23514` / `pricehist_unitprice_check` | “Unit price must be zero or greater.” |
| `23502` / `customer.custname` | “Enter a customer name.” |
| `23502` / `product.description` | “Enter a product description.” |
| `23502` / `pricehist.effdate` | “Enter an effective date for the price.” |
| `23502` / `pricehist.unitprice` | “Enter a unit price.” |

## Development rollback

The migration runner has no down-migration. On a disposable local development
database only, switch to the revision before migration 007 and run
`npm run db:reset`, then `npm run db:hope:migrate`. Do not reset a shared Supabase
database; correct shared-database issues with a new forward migration.
