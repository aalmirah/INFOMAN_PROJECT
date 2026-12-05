Place idempotent PostgreSQL seed scripts here. Use `INSERT ... ON CONFLICT`,
or another repeat-safe pattern, so `npm run db:seed` can run more than once.
Seed files run in filename order, each in its own transaction.

`team.example.csv` contains fake example data only. Copy it to the ignored
`team.csv` and add real team names/emails locally; never commit that roster.

The customer/product demonstration data lives in `demo/001_customer_product_demo.sql`,
outside the root seed runner's file scan so it cannot run without its dedicated
development-host guard. Use the `db:hope:seed:customers-products-demo`,
`db:hope:verify:customers-products-demo`, and
`db:hope:reset:customers-products-demo` commands documented in
[`demo/README.md`](demo/README.md). The reset is a confirmation-protected soft
deactivation of only the reserved C-006..C-025/P-006..P-025 ranges.
