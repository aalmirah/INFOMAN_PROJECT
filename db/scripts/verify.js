'use strict';

const { randomUUID } = require('node:crypto');
const dotenv = require('dotenv');
const { Client } = require('pg');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

function databaseConfig() {
  const required = ['DB_HOST', 'DB_NAME', 'DB_USER'];
  for (const name of required) {
    if (!process.env[name]) {
      throw new Error(`Missing ${name} in the repository .env file.`);
    }
  }
  const port = Number(process.env.DB_PORT || 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DB_PORT must be an integer from 1 to 65535.');
  }
  const sslMode = (process.env.DB_SSL || 'disable').toLowerCase();
  if (!['disable', 'require'].includes(sslMode)) {
    throw new Error('DB_SSL must be either "disable" or "require".');
  }
  return {
    host: process.env.DB_HOST,
    port,
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || '',
    ssl: sslMode === 'require' ? { rejectUnauthorized: true } : false,
    connectionTimeoutMillis: 10000,
  };
}

function report(label, actual, expected, failures) {
  const passed = actual === expected;
  const display = (value) => {
    if (typeof value === 'number' && /total|P-003 current price|current price of P-003/i.test(label)) {
      return value.toFixed(2);
    }
    return String(value);
  };
  console.log(`${passed ? 'PASS' : 'FAIL'} ${label}: expected ${display(expected)}, got ${display(actual)}`);
  if (!passed) failures.push(label);
}

async function verifyCustomerProductAccess(client, failures) {
  const { rows: roles } = await client.query(`
    SELECT role_id, name
    FROM role
    WHERE name IN ('Admin', 'Superadmin', 'User')
      AND status = 'Active'
    ORDER BY name
  `);
  report('active customer/product verification roles', roles.length, 3, failures);
  if (roles.length !== 3) return;

  await client.query('BEGIN');
  try {
    for (const role of roles) {
      const email = `sprint2-verify-${randomUUID()}-${role.name.toLowerCase()}@example.test`;
      const { rows } = await client.query(
        `INSERT INTO app_user (first_name, last_name, email, role_id)
         VALUES ('Sprint 2', 'Verifier', $1, $2)
         RETURNING user_id`,
        [email, role.role_id],
      );
      await client.query(
        "SELECT set_config('app.actor_user_id', $1, true)",
        [String(rows[0].user_id)],
      );

      const { rows: roleRows } = await client.query(`
        SELECT public.app_actor_role() AS actor_role,
               (SELECT count(*)::integer FROM customer_management_admin) AS customer_admin_count,
               (SELECT count(*)::integer FROM customer_active) AS customer_active_count,
               (SELECT count(*)::integer FROM customer) AS customer_base_count,
               (SELECT count(*)::integer FROM customer WHERE status = 'Active') AS customer_base_active_count,
               (SELECT count(*)::integer FROM product_management_admin) AS product_admin_count,
               (SELECT count(*)::integer FROM product_active) AS product_active_count,
               (SELECT count(*)::integer FROM product) AS product_base_count,
               (SELECT count(*)::integer FROM product WHERE status = 'Active') AS product_base_active_count,
               (SELECT count(*)::integer FROM pricehist_management_admin) AS pricehist_admin_count,
               (SELECT count(*)::integer FROM pricehist_active) AS pricehist_active_count,
               (SELECT count(*)::integer FROM pricehist) AS pricehist_base_count,
               (SELECT count(*)::integer FROM pricehist WHERE status = 'Active') AS pricehist_base_active_count
      `);
      const actual = roleRows[0];
      report(`${role.name} actor context`, actual.actor_role, role.name, failures);
      const isAdmin = role.name === 'Admin' || role.name === 'Superadmin';
      if (isAdmin) {
        report(`${role.name} customer all-row access`, actual.customer_admin_count, actual.customer_base_count, failures);
        report(`${role.name} product all-row access`, actual.product_admin_count, actual.product_base_count, failures);
        report(`${role.name} price-history all-row access`, actual.pricehist_admin_count, actual.pricehist_base_count, failures);
      } else {
        report('User customer active-only access', actual.customer_active_count, actual.customer_base_active_count, failures);
        report('User customer management view denied', actual.customer_admin_count, 0, failures);
        report('User product active-only access', actual.product_active_count, actual.product_base_active_count, failures);
        report('User product management view denied', actual.product_admin_count, 0, failures);
        report('User price-history active-only access', actual.pricehist_active_count, actual.pricehist_base_active_count, failures);
        report('User price-history management view denied', actual.pricehist_admin_count, 0, failures);
      }

      const { rows: currentPriceRows } = await client.query(`
        SELECT
          (SELECT current_price FROM product_management_admin WHERE prodcode = 'P-003') AS admin_p003_price,
          (SELECT current_price FROM product_management_admin WHERE prodcode = 'P-004') AS admin_p004_price,
          (SELECT current_price FROM product_active WHERE prodcode = 'P-003') AS active_p003_price,
          (SELECT count(*)::integer FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name IN ('customer_active', 'product_active', 'pricehist_active')
             AND column_name IN ('status', 'stamp')) AS restricted_column_count,
          (SELECT count(*)::integer FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name IN (
               'customer_management_admin',
               'product_management_admin',
               'pricehist_management_admin'
             )
             AND column_name IN ('status', 'stamp')) AS management_column_count,
          (SELECT count(*)::integer FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'product'
             AND column_name = 'current_price') AS stored_current_price_column_count
      `);
      const prices = currentPriceRows[0];
      if (isAdmin) {
        report(`${role.name} P-003 current price`, prices.admin_p003_price === null
          ? null
          : Number(prices.admin_p003_price), 28, failures);
        report(`${role.name} P-004 has no current price`, prices.admin_p004_price, null, failures);
      } else {
        report('User P-003 current price', prices.active_p003_price === null
          ? null
          : Number(prices.active_p003_price), 28, failures);
      }
      report('User views omit status and stamp columns', prices.restricted_column_count, 0, failures);
      report(`${role.name} management views expose status and stamp`, prices.management_column_count, 6, failures);
      report('Current price is not stored on product', prices.stored_current_price_column_count, 0, failures);
    }

    const { rows: deleteGuardRows } = await client.query(`
      SELECT count(*)::integer AS count
      FROM pg_trigger
      WHERE NOT tgisinternal
        AND tgname IN (
          'customer_no_hard_delete', 'customer_no_truncate',
          'product_no_hard_delete', 'product_no_truncate',
          'pricehist_no_hard_delete', 'pricehist_no_truncate'
        )
        AND tgenabled <> 'D'
    `);
    report('soft-delete guards installed', deleteGuardRows[0].count, 6, failures);

    const deleteChecks = [
      {
        label: 'customer physical delete rejected',
        sql: "DELETE FROM public.customer WHERE custno = 'C-005'",
      },
      {
        label: 'product physical delete rejected',
        sql: "DELETE FROM public.product WHERE prodcode = 'P-005'",
      },
      {
        label: 'price-history physical delete rejected',
        sql: "DELETE FROM public.pricehist WHERE prodcode = 'P-003' AND effdate = DATE '2025-02-01'",
      },
      {
        label: 'customer truncate rejected',
        sql: 'TRUNCATE TABLE public.customer CASCADE',
      },
      {
        label: 'product truncate rejected',
        sql: 'TRUNCATE TABLE public.product CASCADE',
      },
      {
        label: 'price-history truncate rejected',
        sql: 'TRUNCATE TABLE public.pricehist CASCADE',
      },
    ];
    for (const [index, check] of deleteChecks.entries()) {
      const savepoint = `soft_delete_check_${index + 1}`;
      await client.query(`SAVEPOINT ${savepoint}`);
      let rejected = false;
      try {
        await client.query(check.sql);
      } catch (error) {
        if (!error.message.includes('Physical deletion from')) throw error;
        rejected = true;
      } finally {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        await client.query(`RELEASE SAVEPOINT ${savepoint}`);
      }
      report(check.label, rejected, true, failures);
    }
  } finally {
    await client.query('ROLLBACK');
  }
}

async function verifyCustomerProductConstraints(client, failures) {
  const { rows } = await client.query(`
    SELECT
      (SELECT count(*)::integer FROM pay_terms
       WHERE pay_term = ANY(ARRAY['COD', '30D', '45D'])) AS legacy_pay_terms,
      (SELECT count(*)::integer FROM pay_terms
       WHERE pay_term = ANY(ARRAY['Net 15', 'Net 30', 'Net 45', 'COD', 'Prepaid'])) AS guide_pay_terms,
      (SELECT count(*)::integer FROM unit_of_measure
       WHERE unit_code = ANY(ARRAY['pc', 'ea', 'mtr', 'pkg', 'ltr'])) AS legacy_units,
      (SELECT count(*)::integer FROM unit_of_measure
       WHERE unit_code = ANY(ARRAY['pcs', 'can', 'pair', 'meter', 'box', 'kg', 'liter'])) AS requested_units,
      (SELECT count(*)::integer FROM customer
       WHERE custname IS NULL OR custname = '' OR custname <> btrim(custname)) AS invalid_customer_names,
      (SELECT count(*)::integer FROM product
       WHERE description IS NULL OR description = '' OR description <> btrim(description)) AS invalid_product_descriptions,
      (SELECT count(*)::integer FROM pricehist
       WHERE effdate IS NULL OR unitprice IS NULL OR unitprice < 0) AS invalid_price_history
  `);
  const catalogue = rows[0];
  report('legacy payment terms preserved', catalogue.legacy_pay_terms, 3, failures);
  report('guide payment terms seeded', catalogue.guide_pay_terms, 5, failures);
  report('legacy product units preserved', catalogue.legacy_units, 5, failures);
  report('requested product units seeded', catalogue.requested_units, 7, failures);
  report('existing customer names pass trimmed validation', catalogue.invalid_customer_names, 0, failures);
  report('existing product descriptions pass trimmed validation', catalogue.invalid_product_descriptions, 0, failures);
  report('existing price history passes non-null/nonnegative validation', catalogue.invalid_price_history, 0, failures);

  await client.query('BEGIN');
  try {
    const validUpdates = [
      {
        label: 'valid guide pay term accepted',
        sql: "UPDATE customer SET payterm = 'Net 15', custname = 'Validation Customer' WHERE custno = 'C-001'",
      },
      {
        label: 'valid requested product unit accepted',
        sql: "UPDATE product SET unit = 'meter', description = 'Validation Product' WHERE prodcode = 'P-001'",
      },
      {
        label: 'zero price accepted',
        sql: "UPDATE pricehist SET unitprice = 0 WHERE prodcode = 'P-003' AND effdate = DATE '2025-02-01'",
      },
    ];
    for (const test of validUpdates) {
      const result = await client.query(test.sql);
      report(test.label, result.rowCount, 1, failures);
    }

    const inactiveTerm = await client.query(
      "UPDATE pay_terms SET status = 'Inactive' WHERE pay_term = 'Net 15'",
    );
    report('payment term soft deactivation accepted', inactiveTerm.rowCount, 1, failures);
    const inactiveUnit = await client.query(
      "UPDATE unit_of_measure SET status = 'Inactive' WHERE unit_code = 'meter'",
    );
    report('unit soft deactivation accepted', inactiveUnit.rowCount, 1, failures);

    const { rows: [testCodes] } = await client.query(`
      SELECT
        (SELECT 'C-' || lpad(code::text, 3, '0')
         FROM generate_series(0, 999) AS candidates(code)
         WHERE NOT EXISTS (
           SELECT 1 FROM customer c
           WHERE c.custno = 'C-' || lpad(code::text, 3, '0')
         )
         ORDER BY code LIMIT 1) AS customer_code,
        (SELECT 'P-' || lpad(code::text, 3, '0')
         FROM generate_series(0, 999) AS candidates(code)
         WHERE NOT EXISTS (
           SELECT 1 FROM product p
           WHERE p.prodcode = 'P-' || lpad(code::text, 3, '0')
         )
         ORDER BY code LIMIT 1) AS invalid_unit_product_code,
        (SELECT 'P-' || lpad(code::text, 3, '0')
         FROM generate_series(0, 999) AS candidates(code)
         WHERE NOT EXISTS (
           SELECT 1 FROM product p
           WHERE p.prodcode = 'P-' || lpad(code::text, 3, '0')
         )
         ORDER BY code OFFSET 1 LIMIT 1) AS price_product_code
    `);
    if (
      !testCodes.customer_code ||
      !testCodes.invalid_unit_product_code ||
      !testCodes.price_product_code
    ) {
      throw new Error('Could not find unused C-### and P-### codes for insertion validation tests.');
    }

    const priceProduct = await client.query(
      `INSERT INTO product (prodcode, description, unit)
       VALUES ($1, 'Validation price product', 'pc')`,
      [testCodes.price_product_code],
    );
    report('valid product insert for price validation', priceProduct.rowCount, 1, failures);

    const rejectedValues = [
      {
        label: "invalid pay term 'Net 99'",
        sql: "UPDATE customer SET payterm = 'Net 99' WHERE custno = 'C-001'",
        sqlState: '23503',
      },
      {
        label: "invalid pay term 'Net 99' on insert",
        sql: `INSERT INTO customer (custno, custname, address, payterm)
              VALUES ($1, 'Validation Customer', 'Temporary test row', 'Net 99')`,
        values: [testCodes.customer_code],
        sqlState: '23503',
      },
      {
        label: 'inactive payment term cannot be assigned',
        sql: "UPDATE customer SET payterm = 'Net 15' WHERE custno = 'C-001'",
        sqlState: '23503',
      },
      {
        label: "invalid unit 'bananas'",
        sql: "UPDATE product SET unit = 'bananas' WHERE prodcode = 'P-001'",
        sqlState: '23503',
      },
      {
        label: "invalid unit 'bananas' on insert",
        sql: `INSERT INTO product (prodcode, description, unit)
              VALUES ($1, 'Validation product', 'bananas')`,
        values: [testCodes.invalid_unit_product_code],
        sqlState: '23503',
      },
      {
        label: 'inactive unit cannot be assigned',
        sql: "UPDATE product SET unit = 'meter' WHERE prodcode = 'P-001'",
        sqlState: '23503',
      },
      {
        label: 'NULL customer name',
        sql: "UPDATE customer SET custname = NULL WHERE custno = 'C-001'",
        sqlState: '23502',
      },
      {
        label: 'empty customer name',
        sql: "UPDATE customer SET custname = '' WHERE custno = 'C-001'",
        sqlState: '23514',
      },
      {
        label: 'empty customer name on insert',
        sql: `INSERT INTO customer (custno, custname, address, payterm)
              VALUES ($1, '', 'Temporary test row', 'COD')`,
        values: [testCodes.customer_code],
        sqlState: '23514',
      },
      {
        label: 'whitespace-only customer name',
        sql: "UPDATE customer SET custname = '   ' WHERE custno = 'C-001'",
        sqlState: '23514',
      },
      {
        label: 'padded customer name',
        sql: "UPDATE customer SET custname = ' padded ' WHERE custno = 'C-001'",
        sqlState: '23514',
      },
      {
        label: 'empty product description',
        sql: "UPDATE product SET description = '' WHERE prodcode = 'P-001'",
        sqlState: '23514',
      },
      {
        label: 'NULL product description',
        sql: "UPDATE product SET description = NULL WHERE prodcode = 'P-001'",
        sqlState: '23502',
      },
      {
        label: 'negative price',
        sql: "UPDATE pricehist SET unitprice = -0.01 WHERE prodcode = 'P-003' AND effdate = DATE '2025-02-01'",
        sqlState: '23514',
      },
      {
        label: 'negative price on insert',
        sql: `INSERT INTO pricehist (effdate, prodcode, unitprice)
              VALUES (DATE '2099-01-01', $1, -0.01)`,
        values: [testCodes.price_product_code],
        sqlState: '23514',
      },
      {
        label: 'NULL unit price',
        sql: "UPDATE pricehist SET unitprice = NULL WHERE prodcode = 'P-003' AND effdate = DATE '2025-02-01'",
        sqlState: '23502',
      },
      {
        label: 'NULL price effective date',
        sql: "UPDATE pricehist SET effdate = NULL WHERE prodcode = 'P-003' AND effdate = DATE '2025-02-01'",
        sqlState: '23502',
      },
      {
        label: 'invalid customer code format',
        sql: `INSERT INTO customer (custno, custname, address, payterm)
              VALUES ('X-001', 'Validation Customer', 'Temporary test row', 'COD')`,
        sqlState: '23514',
      },
      {
        label: 'invalid product code format',
        sql: `INSERT INTO product (prodcode, description, unit)
              VALUES ('X-001', 'Validation Product', 'pc')`,
        sqlState: '23514',
      },
    ];

    for (const [index, test] of rejectedValues.entries()) {
      const savepoint = `constraint_rejection_${index + 1}`;
      await client.query(`SAVEPOINT ${savepoint}`);
      let actualError;
      try {
        await client.query(test.sql, test.values || []);
      } catch (error) {
        actualError = error;
      } finally {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        await client.query(`RELEASE SAVEPOINT ${savepoint}`);
      }

      if (!actualError) {
        report(`${test.label} rejected`, false, true, failures);
      } else if (actualError.code !== test.sqlState) {
        report(
          `${test.label} SQLSTATE`,
          actualError.code,
          test.sqlState,
          failures,
        );
        console.log(`FAIL ${test.label} database message: ${actualError.message}`);
      } else {
        console.log(
          `PASS ${test.label}: SQLSTATE ${actualError.code}; ${actualError.message}`,
        );
      }
    }
  } finally {
    await client.query('ROLLBACK');
  }
}

async function verifySalesTotals(client, failures) {
  const { rows: lineSummary } = await client.query(`
    SELECT count(*)::integer AS line_count,
           count(*) FILTER (WHERE unitprice IS NULL)::integer AS unpriced_line_count
    FROM public.v_sales_line_amounts
  `);
  report('active sale-detail lines', lineSummary[0].line_count, 13, failures);
  report(
    'active sale-detail lines with an eligible price',
    lineSummary[0].unpriced_line_count,
    0,
    failures,
  );

  const { rows: sampleLineRows } = await client.query(`
    SELECT transno, prodcode, unitprice, line_total
    FROM public.v_sales_line_amounts
    WHERE (transno, prodcode) IN (
      ('T-001', 'P-001'),
      ('T-002', 'P-003'),
      ('T-003', 'P-001'),
      ('T-004', 'P-003')
    )
  `);
  const sampleLines = new Map(
    sampleLineRows.map((row) => [`${row.transno}:${row.prodcode}`, row]),
  );
  const expectedLines = [
    ['T-001', 'P-001', 100, 100],
    ['T-002', 'P-003', 20, 20],
    ['T-003', 'P-001', 200, 400],
    ['T-004', 'P-003', 28, 28],
  ];
  for (const [transno, prodcode, expectedPrice, expectedAmount] of expectedLines) {
    const actual = sampleLines.get(`${transno}:${prodcode}`);
    report(`${transno} ${prodcode} effective unit price`,
      actual?.unitprice === null || actual === undefined ? null : Number(actual.unitprice),
      expectedPrice,
      failures);
    report(`${transno} ${prodcode} line amount`,
      actual?.line_total === null || actual === undefined ? null : Number(actual.line_total),
      expectedAmount,
      failures);
  }

  const { rows: totalRows } = await client.query(`
    SELECT transno, sales_status, total_sales, unpriced_line_count
    FROM public.v_sales_transaction_totals
    WHERE transno IN ('T-001', 'T-002', 'T-003', 'T-004')
  `);
  const totals = new Map(totalRows.map((row) => [row.transno, row]));
  const expectedTotals = [
    ['T-001', 'Active', 234.5],
    ['T-002', 'Active', 140],
    ['T-003', 'Active', 510],
    ['T-004', 'Inactive', 228],
  ];
  for (const [transno, expectedStatus, expectedTotal] of expectedTotals) {
    const actual = totals.get(transno);
    report(`${transno} sales status`, actual?.sales_status, expectedStatus, failures);
    report(
      `${transno} transaction total`,
      actual === undefined || actual.total_sales === null ? null : Number(actual.total_sales),
      expectedTotal,
      failures,
    );
    report(`${transno} unpriced active lines`, actual?.unpriced_line_count, 0, failures);
  }

  const { rows: activeSalesRows } = await client.query(`
    SELECT CASE
             WHEN count(*) FILTER (WHERE unpriced_line_count > 0) > 0 THEN NULL
             ELSE coalesce(sum(total_sales), 0::numeric)
           END AS total
    FROM public.v_sales_transaction_totals
    WHERE sales_status = 'Active'
  `);
  report('active sales total', Number(activeSalesRows[0].total), 884.5, failures);

  await client.query('BEGIN');
  try {
    const { rows: priceRows } = await client.query(`
      UPDATE public.pricehist
      SET status = 'Inactive'
      WHERE prodcode = 'P-003'
        AND effdate = DATE '2025-02-01'
        AND status = 'Active'
      RETURNING prodcode
    `);
    report('temporary price-history deactivation fixture', priceRows.length, 1, failures);

    const { rows: fallbackRows } = await client.query(`
      SELECT unitprice, line_total
      FROM public.v_sales_line_amounts
      WHERE transno = 'T-003'
        AND prodcode = 'P-003'
    `);
    report('latest active historical price fallback', Number(fallbackRows[0]?.unitprice), 20, failures);
    report('fallback-priced line amount', Number(fallbackRows[0]?.line_total), 20, failures);

    await client.query('SAVEPOINT missing_price_check');
    try {
      const { rows: missingPriceRows } = await client.query(`
        UPDATE public.pricehist
        SET status = 'Inactive'
        WHERE prodcode = 'P-005'
          AND status = 'Active'
        RETURNING effdate
      `);
      report('temporary missing-price fixture', missingPriceRows.length, 2, failures);

      const { rows: incompleteTotals } = await client.query(`
        SELECT total_sales, unpriced_line_count
        FROM public.v_sales_transaction_totals
        WHERE transno = 'T-001'
      `);
      report('missing effective price leaves total unknown',
        incompleteTotals[0]?.total_sales === null ? null : Number(incompleteTotals[0]?.total_sales),
        null,
        failures);
      report('missing effective price is visible',
        incompleteTotals[0]?.unpriced_line_count,
        1,
        failures);
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT missing_price_check');
      await client.query('RELEASE SAVEPOINT missing_price_check');
    }

    const { rows: detailRows } = await client.query(`
      UPDATE public.salesdetail
      SET status = 'Inactive'
      WHERE transno = 'T-001'
        AND prodcode = 'P-003'
        AND status = 'Active'
      RETURNING prodcode
    `);
    report('temporary inactive sale-detail fixture', detailRows.length, 1, failures);

    const { rows: inactiveLineRows } = await client.query(`
      SELECT total_sales,
             (SELECT count(*)::integer
              FROM public.v_sales_line_amounts
              WHERE transno = 'T-001') AS active_line_count
      FROM public.v_sales_transaction_totals
      WHERE transno = 'T-001'
    `);
    report('inactive sale-detail line excluded from transaction total',
      Number(inactiveLineRows[0]?.total_sales), 206.5, failures);
    report('inactive sale-detail line excluded from line view',
      inactiveLineRows[0]?.active_line_count, 3, failures);

    const { rows: reducedActiveSales } = await client.query(`
      SELECT coalesce(sum(total_sales), 0::numeric) AS total
      FROM public.v_sales_transaction_totals
      WHERE sales_status = 'Active'
        AND unpriced_line_count = 0
    `);
    report('inactive sale-detail line excluded from active sales',
      Number(reducedActiveSales[0].total), 856.5, failures);
  } finally {
    await client.query('ROLLBACK');
  }
}

async function verifyPaymentBalances(client, failures) {
  const { rows: transactionRows } = await client.query(`
    SELECT transno, custno, sales_status, total_sales, total_paid, balance_due
    FROM public.v_sales_transaction_balances
    WHERE transno IN ('T-001', 'T-002', 'T-003', 'T-004')
  `);
  const transactions = new Map(transactionRows.map((row) => [row.transno, row]));
  const expectedTransactions = [
    ['T-001', 'C-001', 'Active', 234.5, 100, 134.5],
    ['T-002', 'C-002', 'Active', 140, 140, 0],
    ['T-003', 'C-003', 'Active', 510, 510, 0],
    ['T-004', 'C-004', 'Inactive', 228, 50, 178],
  ];
  for (const [transno, custno, status, sales, paid, due] of expectedTransactions) {
    const actual = transactions.get(transno);
    report(`${transno} balance customer`, actual?.custno, custno, failures);
    report(`${transno} balance sale status`, actual?.sales_status, status, failures);
    report(`${transno} sale total`,
      actual === undefined || actual.total_sales === null ? null : Number(actual.total_sales),
      sales,
      failures);
    report(`${transno} active payments`,
      actual === undefined ? null : Number(actual.total_paid),
      paid,
      failures);
    report(`${transno} remaining balance`,
      actual === undefined || actual.balance_due === null ? null : Number(actual.balance_due),
      due,
      failures);
  }

  const { rows: customerRows } = await client.query(`
    SELECT custno, total_sales, total_paid, balance_due, active_transaction_count
    FROM public.v_customer_balances
  `);
  const customers = new Map(customerRows.map((row) => [row.custno, row]));
  const expectedCustomers = [
    ['C-001', 234.5, 100, 134.5, 1],
    ['C-002', 140, 140, 0, 1],
    ['C-003', 510, 510, 0, 1],
    ['C-005', 0, 0, 0, 0],
  ];
  report('active customers in balance view', customerRows.length, 4, failures);
  report('inactive customer excluded from balance view', customers.has('C-004'), false, failures);
  for (const [custno, sales, paid, due, transactionCount] of expectedCustomers) {
    const actual = customers.get(custno);
    report(`${custno} sales total`,
      actual === undefined || actual.total_sales === null ? null : Number(actual.total_sales),
      sales,
      failures);
    report(`${custno} active payments`,
      actual === undefined ? null : Number(actual.total_paid),
      paid,
      failures);
    report(`${custno} balance`,
      actual === undefined || actual.balance_due === null ? null : Number(actual.balance_due),
      due,
      failures);
    report(`${custno} active transaction count`,
      actual?.active_transaction_count,
      transactionCount,
      failures);
  }

  const { rows: customerTotals } = await client.query(`
    SELECT coalesce(sum(total_sales), 0::numeric) AS total_sales,
           coalesce(sum(total_paid), 0::numeric) AS total_paid,
           coalesce(sum(balance_due), 0::numeric) AS balance_due
    FROM public.v_customer_balances
  `);
  report('active customer sales rollup', Number(customerTotals[0].total_sales), 884.5, failures);
  report('active customer payment rollup', Number(customerTotals[0].total_paid), 750, failures);
  report('active customer balance rollup', Number(customerTotals[0].balance_due), 134.5, failures);

  await client.query('BEGIN');
  try {
    const inactiveTransno = `TS${randomUUID().replaceAll('-', '').slice(0, 6).toUpperCase()}`;
    const insertedInactiveSale = await client.query(`
      INSERT INTO public.sales (transno, salesdate, custno, empno, status)
      VALUES ($1, DATE '2025-01-05', 'C-001', 'E-001', 'Inactive')
    `, [inactiveTransno]);
    report('temporary inactive sale fixture', insertedInactiveSale.rowCount, 1, failures);

    const { rows: customerAfterInactiveSale } = await client.query(`
      SELECT total_sales, active_transaction_count
      FROM public.v_customer_balances
      WHERE custno = 'C-001'
    `);
    report('inactive sale excluded from customer transaction count',
      customerAfterInactiveSale[0]?.active_transaction_count, 1, failures);
    report('inactive sale excluded from customer total',
      Number(customerAfterInactiveSale[0]?.total_sales), 234.5, failures);

    const testPaymentOrno = `PV${randomUUID().replaceAll('-', '').slice(0, 6).toUpperCase()}`;
    const insertedPayment = await client.query(`
      INSERT INTO public.payment (orno, paydate, amount, transno, status)
      VALUES ($1, DATE '2025-01-05', 25.00, 'T-001', 'Active')
    `, [testPaymentOrno]);
    report('temporary additional payment fixture', insertedPayment.rowCount, 1, failures);

    const { rows: partialPaymentRows } = await client.query(`
      SELECT total_paid, balance_due
      FROM public.v_sales_transaction_balances
      WHERE transno = 'T-001'
    `);
    report('multiple active payments aggregated',
      Number(partialPaymentRows[0]?.total_paid), 125, failures);
    report('partial payment balance updated',
      Number(partialPaymentRows[0]?.balance_due), 109.5, failures);

    const deactivatedPayments = await client.query(`
      UPDATE public.payment
      SET status = 'Inactive'
      WHERE transno = 'T-001'
        AND status = 'Active'
    `);
    report('temporary active payments deactivated', deactivatedPayments.rowCount, 2, failures);

    const { rows: unpaidRows } = await client.query(`
      SELECT total_paid, balance_due
      FROM public.v_sales_transaction_balances
      WHERE transno = 'T-001'
    `);
    report('unpaid sale has zero active payments', Number(unpaidRows[0]?.total_paid), 0, failures);
    report('unpaid sale balance equals sale total', Number(unpaidRows[0]?.balance_due), 234.5, failures);

    const { rows: unpaidCustomerRows } = await client.query(`
      SELECT total_paid, balance_due
      FROM public.v_customer_balances
      WHERE custno = 'C-001'
    `);
    report('inactive payments excluded from customer rollup',
      Number(unpaidCustomerRows[0]?.total_paid), 0, failures);
    report('unpaid customer balance', Number(unpaidCustomerRows[0]?.balance_due), 234.5, failures);

    await client.query('SAVEPOINT incomplete_balance_check');
    try {
      const { rows: inactivePriceRows } = await client.query(`
        UPDATE public.pricehist
        SET status = 'Inactive'
        WHERE prodcode = 'P-005'
          AND status = 'Active'
        RETURNING effdate
      `);
      report('temporary unpriced-sale fixture', inactivePriceRows.length, 2, failures);

      const { rows: incompleteTransaction } = await client.query(`
        SELECT total_sales, total_paid, balance_due
        FROM public.v_sales_transaction_balances
        WHERE transno = 'T-001'
      `);
      report('unpriced sale total remains unknown',
        incompleteTransaction[0]?.total_sales === null
          ? null
          : Number(incompleteTransaction[0]?.total_sales),
        null,
        failures);
      report('unpriced sale balance remains unknown',
        incompleteTransaction[0]?.balance_due === null
          ? null
          : Number(incompleteTransaction[0]?.balance_due),
        null,
        failures);

      const { rows: incompleteCustomer } = await client.query(`
        SELECT total_sales, balance_due
        FROM public.v_customer_balances
        WHERE custno = 'C-001'
      `);
      report('unpriced customer total remains unknown',
        incompleteCustomer[0]?.total_sales === null
          ? null
          : Number(incompleteCustomer[0]?.total_sales),
        null,
        failures);
      report('unpriced customer balance remains unknown',
        incompleteCustomer[0]?.balance_due === null
          ? null
          : Number(incompleteCustomer[0]?.balance_due),
        null,
        failures);
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT incomplete_balance_check');
      await client.query('RELEASE SAVEPOINT incomplete_balance_check');
    }
  } finally {
    await client.query('ROLLBACK');
  }
}

async function main() {
  const client = new Client(databaseConfig());
  try {
    await client.connect();
  } catch (error) {
    const details = Array.isArray(error.errors)
      ? error.errors.map((cause) => cause.message).filter(Boolean).join('; ')
      : error.message;
    const connectionError = new Error(
      `Could not connect to the database${error.code ? ` (${error.code})` : ''}: ${details || 'unknown connection error'}`,
      { cause: error },
    );
    await client.end();
    throw connectionError;
  }
  const failures = [];

  try {
    const tables = [
      'employee',
      'job',
      'department',
      'jobhistory',
      'customer',
      'product',
      'pricehist',
      'sales',
      'salesdetail',
      'payment',
    ];
    console.log('Row counts:');
    for (const table of tables) {
      const { rows } = await client.query(`SELECT count(*)::integer AS count FROM ${table}`);
      console.log(`${table}: ${rows[0].count}`);
    }

    const { rows: activeRoleRows } = await client.query(
      "SELECT count(*)::integer AS count FROM role WHERE status = 'Active'",
    );
    report('active default roles', activeRoleRows[0].count, 3, failures);

    const { rows: activeModuleRows } = await client.query(
      "SELECT count(*)::integer AS count FROM module WHERE status = 'Active'",
    );
    report('active modules', activeModuleRows[0].count, 5, failures);

    const expectedModuleRights = new Map([
      ['Customer', 3],
      ['Product', 6],
      ['Human Resources', 13],
      ['Sales', 7],
      ['Reports', 7],
    ]);
    const { rows: moduleRightRows } = await client.query(
      'SELECT module_name, active_right_count FROM v_module_right_counts',
    );
    const moduleRightCounts = new Map(
      moduleRightRows.map((row) => [row.module_name, row.active_right_count]),
    );
    console.log('Active rights by module:');
    for (const [moduleName, expected] of expectedModuleRights) {
      const actual = moduleRightCounts.get(moduleName);
      console.log(`${moduleName}: ${actual === undefined ? 'missing' : actual}`);
      report(`${moduleName} active rights`, actual, expected, failures);
    }

    const { rows: activeRightRows } = await client.query(
      "SELECT count(*)::integer AS count FROM rights WHERE status = 'Active'",
    );
    report('active rights count', activeRightRows[0].count, 36, failures);

    await verifySalesTotals(client, failures);
    await verifyPaymentBalances(client, failures);

    const { rows: currentPriceRows } = await client.query(`
      SELECT unitprice
      FROM pricehist
      WHERE prodcode = 'P-003' AND status = 'Active'
        AND effdate <= CURRENT_DATE
      ORDER BY effdate DESC
      LIMIT 1
    `);
    const currentPrice = currentPriceRows.length === 0
      ? null
      : Number(currentPriceRows[0].unitprice);
    report('current price of P-003', currentPrice, 28, failures);

    const { rows: fixtureRows } = await client.query(`
      SELECT
        (SELECT count(*)::integer FROM customer
         WHERE custno IN ('C-001', 'C-002', 'C-003', 'C-004', 'C-005')) AS customer_samples,
        (SELECT count(*)::integer FROM customer
         WHERE custno IN ('C-001', 'C-002', 'C-003', 'C-005') AND status = 'Active') AS active_customer_samples,
        (SELECT count(*)::integer FROM customer
         WHERE custno = 'C-004' AND status = 'Inactive') AS inactive_customer_sample,
        (SELECT count(*)::integer FROM product
         WHERE prodcode IN ('P-001', 'P-002', 'P-003', 'P-004', 'P-005')) AS product_samples,
        (SELECT count(*)::integer FROM product
         WHERE prodcode IN ('P-001', 'P-002', 'P-003', 'P-005') AND status = 'Active') AS active_product_samples,
        (SELECT count(*)::integer FROM product
         WHERE prodcode = 'P-004' AND status = 'Inactive') AS inactive_product_sample
    `);
    report('customer sample IDs C-001..C-005', fixtureRows[0].customer_samples, 5, failures);
    report('active customer samples', fixtureRows[0].active_customer_samples, 4, failures);
    report('C-004 is inactive', fixtureRows[0].inactive_customer_sample, 1, failures);
    report('product sample IDs P-001..P-005', fixtureRows[0].product_samples, 5, failures);
    report('active product samples', fixtureRows[0].active_product_samples, 4, failures);
    report('P-004 is inactive', fixtureRows[0].inactive_product_sample, 1, failures);

    const { rows: noCurrentPriceRows } = await client.query(`
      SELECT NOT EXISTS (
        SELECT 1
        FROM pricehist ph
        WHERE ph.prodcode = 'P-004'
          AND ph.status = 'Active'
          AND ph.effdate <= CURRENT_DATE
          AND ph.effdate = (
            SELECT max(current_price.effdate)
            FROM pricehist current_price
            WHERE current_price.prodcode = ph.prodcode
              AND current_price.status = 'Active'
              AND current_price.effdate <= CURRENT_DATE
          )
      ) AS has_no_current_price
    `);
    report('P-004 has no current price', noCurrentPriceRows[0].has_no_current_price, true, failures);

    await verifyCustomerProductAccess(client, failures);
    await verifyCustomerProductConstraints(client, failures);

    const { rows: orphanRows } = await client.query(`
      SELECT sum(orphan_count)::integer AS count
      FROM (
        SELECT count(*) AS orphan_count FROM jobhistory child
          LEFT JOIN employee parent ON parent.empno = child.empno WHERE parent.empno IS NULL
        UNION ALL
        SELECT count(*) FROM jobhistory child
          LEFT JOIN job parent ON parent.jobcode = child.jobcode WHERE parent.jobcode IS NULL
        UNION ALL
        SELECT count(*) FROM jobhistory child
          LEFT JOIN department parent ON parent.deptcode = child.deptcode WHERE parent.deptcode IS NULL
        UNION ALL
        SELECT count(*) FROM sales child
          LEFT JOIN customer parent ON parent.custno = child.custno WHERE parent.custno IS NULL
        UNION ALL
        SELECT count(*) FROM sales child
          LEFT JOIN employee parent ON parent.empno = child.empno WHERE parent.empno IS NULL
        UNION ALL
        SELECT count(*) FROM salesdetail child
          LEFT JOIN sales parent ON parent.transno = child.transno WHERE parent.transno IS NULL
        UNION ALL
        SELECT count(*) FROM salesdetail child
          LEFT JOIN product parent ON parent.prodcode = child.prodcode WHERE parent.prodcode IS NULL
        UNION ALL
        SELECT count(*) FROM payment child
          LEFT JOIN sales parent ON parent.transno = child.transno WHERE parent.transno IS NULL
        UNION ALL
        SELECT count(*) FROM pricehist child
          LEFT JOIN product parent ON parent.prodcode = child.prodcode WHERE parent.prodcode IS NULL
      ) orphan_checks
    `);
    report('orphan foreign keys', orphanRows[0].count, 0, failures);
  } finally {
    await client.end();
  }

  if (failures.length > 0) {
    throw new Error(`Verification failed: ${failures.join(', ')}.`);
  }
}

main().catch((error) => {
  console.error(`Database verification failed: ${error.message}`);
  process.exitCode = 1;
});
