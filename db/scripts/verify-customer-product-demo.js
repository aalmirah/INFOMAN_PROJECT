'use strict';

const { connect, databaseConfig, requireDevelopmentTarget } = require('./lib/database');

function report(label, actual, expected, failures) {
  const passed = actual === expected;
  const format = (value) => typeof value === 'number' && /current price|unchanged/i.test(label)
    ? value.toFixed(2)
    : String(value);
  console.log(`${passed ? 'PASS' : 'FAIL'} ${label}: expected ${format(expected)}, got ${format(actual)}`);
  if (!passed) failures.push(label);
}

async function main() {
  const config = databaseConfig();
  requireDevelopmentTarget(config);
  const client = await connect(config);
  const failures = [];
  try {
    const { rows } = await client.query(`
      SELECT
        (SELECT count(*)::integer FROM public.customer) AS customers_total,
        (SELECT count(*)::integer FROM public.customer WHERE status = 'Active') AS customers_active,
        (SELECT count(*)::integer FROM public.customer WHERE status = 'Inactive') AS customers_inactive,
        (SELECT count(*)::integer FROM public.product) AS products_total,
        (SELECT count(*)::integer FROM public.product WHERE status = 'Active') AS products_active,
        (SELECT count(*)::integer FROM public.product WHERE status = 'Inactive') AS products_inactive,
        (SELECT count(*)::integer FROM public.pricehist) AS prices_total,
        (SELECT count(*)::integer FROM public.pricehist WHERE status = 'Active') AS prices_active,
        (SELECT count(*)::integer FROM public.pricehist WHERE status = 'Inactive') AS prices_inactive,
        (SELECT count(*)::integer FROM public.customer
         WHERE custno BETWEEN 'C-006' AND 'C-025') AS demo_customers,
        (SELECT count(*)::integer FROM public.customer
         WHERE custno BETWEEN 'C-006' AND 'C-025' AND status = 'Active') AS demo_customers_active,
        (SELECT count(*)::integer FROM public.customer
         WHERE custno BETWEEN 'C-006' AND 'C-025' AND status = 'Inactive') AS demo_customers_inactive,
        (SELECT count(*)::integer FROM public.product
         WHERE prodcode BETWEEN 'P-006' AND 'P-025') AS demo_products,
        (SELECT count(*)::integer FROM public.product
         WHERE prodcode BETWEEN 'P-006' AND 'P-025' AND status = 'Active') AS demo_products_active,
        (SELECT count(*)::integer FROM public.product
         WHERE prodcode BETWEEN 'P-006' AND 'P-025' AND status = 'Inactive') AS demo_products_inactive,
        (SELECT count(*)::integer FROM public.pricehist
         WHERE prodcode BETWEEN 'P-006' AND 'P-025') AS demo_prices,
        (SELECT count(*)::integer FROM public.pricehist
         WHERE prodcode BETWEEN 'P-006' AND 'P-025' AND status = 'Active') AS demo_prices_active,
        (SELECT count(*)::integer FROM public.pricehist
         WHERE prodcode BETWEEN 'P-006' AND 'P-025' AND status = 'Inactive') AS demo_prices_inactive,
        (SELECT count(*)::integer FROM public.salesdetail
         WHERE prodcode BETWEEN 'P-006' AND 'P-025') AS demo_sale_lines,
        (SELECT count(*)::integer
         FROM public.product AS p
         JOIN LATERAL (
           SELECT ph.unitprice
           FROM public.pricehist AS ph
           WHERE ph.prodcode = p.prodcode
             AND ph.status = 'Active'
             AND ph.effdate <= CURRENT_DATE
           ORDER BY ph.effdate DESC
           LIMIT 1
         ) AS current_price ON true
         WHERE p.status = 'Active') AS active_products_with_current_price,
        (SELECT current_price.unitprice
         FROM public.product AS p
         JOIN LATERAL (
           SELECT ph.unitprice
           FROM public.pricehist AS ph
           WHERE ph.prodcode = p.prodcode
             AND ph.status = 'Active'
             AND ph.effdate <= CURRENT_DATE
           ORDER BY ph.effdate DESC
           LIMIT 1
         ) AS current_price ON true
         WHERE p.prodcode = 'P-023' AND p.status = 'Active') AS future_product_current_price,
        (SELECT count(*)::integer FROM public.pricehist
         WHERE prodcode = 'P-023' AND status = 'Active' AND effdate > CURRENT_DATE) AS future_price_rows,
        (SELECT count(*)::integer FROM public.pricehist
         WHERE prodcode = 'P-025') AS no_price_demo_product_rows,
        (SELECT count(*)::integer FROM public.pricehist
         WHERE prodcode = 'P-024' AND status = 'Inactive') AS inactive_demo_price_rows
    `);
    const data = rows[0];
    console.log(
      `CUSTOMER rows: total=${data.customers_total}, Active=${data.customers_active}, Inactive=${data.customers_inactive}`,
    );
    console.log(
      `PRODUCT rows: total=${data.products_total}, Active=${data.products_active}, Inactive=${data.products_inactive}`,
    );
    console.log(
      `PRICEHIST rows: total=${data.prices_total}, Active=${data.prices_active}, Inactive=${data.prices_inactive}`,
    );

    report('all customer rows', data.customers_total, 25, failures);
    report('all customers Active', data.customers_active, 22, failures);
    report('all customers Inactive', data.customers_inactive, 3, failures);
    report('demo customer rows', data.demo_customers, 20, failures);
    report('demo customers Active', data.demo_customers_active, 18, failures);
    report('demo customers Inactive', data.demo_customers_inactive, 2, failures);
    report('all product rows', data.products_total, 25, failures);
    report('all products Active', data.products_active, 22, failures);
    report('all products Inactive', data.products_inactive, 3, failures);
    report('demo product rows', data.demo_products, 20, failures);
    report('demo products Active', data.demo_products_active, 18, failures);
    report('demo products Inactive', data.demo_products_inactive, 2, failures);
    report('all price-history rows', data.prices_total, 48, failures);
    report('all price-history Active', data.prices_active, 47, failures);
    report('all price-history Inactive', data.prices_inactive, 1, failures);
    report('demo price-history rows', data.demo_prices, 39, failures);
    report('demo price-history Active', data.demo_prices_active, 38, failures);
    report('demo price-history Inactive', data.demo_prices_inactive, 1, failures);
    report('demo products have no sales references', data.demo_sale_lines, 0, failures);
    report('active products with a current price today', data.active_products_with_current_price, 22, failures);
    report('P-023 current price today (future price excluded)', Number(data.future_product_current_price), 445, failures);
    report('P-023 has one future-dated price', data.future_price_rows, 1, failures);
    report('P-025 has no price history', data.no_price_demo_product_rows, 0, failures);
    report('P-024 has one Inactive price-history row', data.inactive_demo_price_rows, 1, failures);

    const { rows: totals } = await client.query(`
      SELECT s.transno,
             COALESCE(SUM(sd.quantity * effective_price.unitprice), 0)::numeric(12, 2) AS total
      FROM public.sales AS s
      LEFT JOIN public.salesdetail AS sd
        ON sd.transno = s.transno AND sd.status = 'Active'
      LEFT JOIN LATERAL (
        SELECT ph.unitprice
        FROM public.pricehist AS ph
        WHERE ph.prodcode = sd.prodcode
          AND ph.effdate <= s.salesdate
          AND ph.status = 'Active'
        ORDER BY ph.effdate DESC
        LIMIT 1
      ) AS effective_price ON true
      WHERE s.transno IN ('T-001', 'T-002', 'T-003')
      GROUP BY s.transno
    `);
    const saleTotals = new Map(totals.map((sale) => [sale.transno, Number(sale.total)]));
    report('T-001 total unchanged', saleTotals.get('T-001'), 234.5, failures);
    report('T-002 total unchanged', saleTotals.get('T-002'), 140, failures);
    report('T-003 total unchanged', saleTotals.get('T-003'), 510, failures);

    const { rows: activeTotal } = await client.query(`
      SELECT COALESCE(SUM(sd.quantity * effective_price.unitprice), 0)::numeric(12, 2) AS total
      FROM public.sales AS s
      JOIN public.salesdetail AS sd
        ON sd.transno = s.transno AND sd.status = 'Active'
      LEFT JOIN LATERAL (
        SELECT ph.unitprice
        FROM public.pricehist AS ph
        WHERE ph.prodcode = sd.prodcode
          AND ph.effdate <= s.salesdate
          AND ph.status = 'Active'
        ORDER BY ph.effdate DESC
        LIMIT 1
      ) AS effective_price ON true
      WHERE s.status = 'Active'
    `);
    report('active sales total unchanged', Number(activeTotal[0].total), 884.5, failures);
  } finally {
    await client.end();
  }

  if (failures.length > 0) {
    throw new Error(`Demo verification failed: ${failures.join(', ')}.`);
  }
}

main().catch((error) => {
  console.error(`Customer/product demo verification failed: ${error.message}`);
  process.exitCode = 1;
});
