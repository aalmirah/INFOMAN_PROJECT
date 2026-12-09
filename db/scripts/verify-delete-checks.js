'use strict';

const { randomUUID } = require('node:crypto');
const dotenv = require('dotenv');
const { Client } = require('pg');
const path = require('node:path');
const { requireDevelopmentTarget } = require('./lib/database');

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

function report(label, passed, detail, failures) {
  console.log(`${passed ? 'PASS' : 'FAIL'} ${label}${detail ? `: ${detail}` : ''}`);
  if (!passed) failures.push(label);
}

async function expectRejected(client, label, query, values, expectedCode, messagePart, failures) {
  await client.query('SAVEPOINT expected_rejection');
  let caught;
  try {
    await client.query(query, values);
  } catch (error) {
    caught = error;
  }
  await client.query('ROLLBACK TO SAVEPOINT expected_rejection');
  await client.query('RELEASE SAVEPOINT expected_rejection');

  const passed = Boolean(
    caught
    && caught.code === expectedCode
    && caught.message.includes(messagePart),
  );
  const detail = caught
    ? `expected ${expectedCode}/${messagePart}; got ${caught.code}: ${caught.message}`
    : `expected ${expectedCode}/${messagePart}; statement succeeded`;
  report(label, passed, detail, failures);
}

async function expectSalesDeleteRestricted(client, label, transno, constraint, failures) {
  await client.query('SAVEPOINT sales_delete_restrict');
  let caught;
  try {
    await client.query('DELETE FROM public.sales WHERE transno = $1', [transno]);
  } catch (error) {
    caught = error;
  }
  await client.query('ROLLBACK TO SAVEPOINT sales_delete_restrict');
  await client.query('RELEASE SAVEPOINT sales_delete_restrict');

  const passed = Boolean(
    caught
    && caught.code === '23503'
    && caught.constraint === constraint,
  );
  const detail = caught
    ? `expected SQLSTATE 23503/${constraint}; got ${caught.code}/${caught.constraint}: ${caught.message}`
    : 'expected a foreign-key rejection; DELETE succeeded';
  report(label, passed, detail, failures);
}

async function verifySalesDeleteRestrictions(client, failures) {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 7).toUpperCase();
  const detailSale = `D${suffix}`;
  const paymentSale = `P${suffix}`;
  const paymentOrno = `M${suffix}`;

  const { rows: constraints } = await client.query(`
    SELECT conname, confdeltype
    FROM pg_constraint
    WHERE contype = 'f'
      AND (
        (conrelid = 'public.salesdetail'::regclass
          AND confrelid = 'public.sales'::regclass
          AND conname = 'salesdetail_sales_fk')
        OR
        (conrelid = 'public.payment'::regclass
          AND confrelid = 'public.sales'::regclass
          AND conname = 'payment_sales_fk')
      )
    ORDER BY conname
  `);
  const deleteActions = {
    r: 'RESTRICT',
    a: 'NO ACTION',
    c: 'CASCADE',
    n: 'SET NULL',
    d: 'SET DEFAULT',
  };
  report(
    'salesdetail and payment foreign keys use ON DELETE RESTRICT',
    constraints.length === 2 && constraints.every((row) => row.confdeltype === 'r'),
    constraints.map((row) => `${row.conname}=${deleteActions[row.confdeltype] || row.confdeltype}`)
      .join(', ') || 'no matching constraints',
    failures,
  );

  await client.query(`
    INSERT INTO public.sales (transno, salesdate, custno, empno, status)
    VALUES
      ($1, CURRENT_DATE, 'C-001', 'E-001', 'Active'),
      ($2, CURRENT_DATE, 'C-001', 'E-001', 'Active')
  `, [detailSale, paymentSale]);
  await client.query(`
    INSERT INTO public.salesdetail (transno, prodcode, quantity, status)
    VALUES ($1, 'P-001', 1, 'Inactive')
  `, [detailSale]);
  await client.query(`
    INSERT INTO public.payment (orno, paydate, amount, transno, status)
    VALUES ($1, CURRENT_DATE, 1.00, $2, 'Inactive')
  `, [paymentOrno, paymentSale]);

  await expectSalesDeleteRestricted(
    client,
    'sales with a detail row reject physical DELETE',
    detailSale,
    'salesdetail_sales_fk',
    failures,
  );
  const { rows: detailAfterDelete } = await client.query(`
    SELECT
      (SELECT count(*)::integer FROM public.sales WHERE transno = $1) AS sales,
      (SELECT count(*)::integer FROM public.salesdetail WHERE transno = $1) AS details
  `, [detailSale]);
  report(
    'rejected detail-linked DELETE preserves both rows',
    detailAfterDelete[0].sales === 1 && detailAfterDelete[0].details === 1,
    `sales=${detailAfterDelete[0].sales}, details=${detailAfterDelete[0].details}`,
    failures,
  );
  await client.query(
    "UPDATE public.sales SET status = 'Inactive' WHERE transno = $1",
    [detailSale],
  );
  const { rows: softDeletedDetailSale } = await client.query(`
    SELECT s.status,
      (SELECT count(*)::integer FROM public.salesdetail WHERE transno = s.transno) AS details
    FROM public.sales AS s
    WHERE s.transno = $1
  `, [detailSale]);
  report(
    'soft-deleting a sale preserves its detail row',
    softDeletedDetailSale[0]?.status === 'Inactive'
      && softDeletedDetailSale[0]?.details === 1,
    `status=${softDeletedDetailSale[0]?.status}, details=${softDeletedDetailSale[0]?.details}`,
    failures,
  );
  await expectSalesDeleteRestricted(
    client,
    'soft-deleted sale with detail still rejects physical DELETE',
    detailSale,
    'salesdetail_sales_fk',
    failures,
  );

  await expectSalesDeleteRestricted(
    client,
    'sales with a payment row reject physical DELETE',
    paymentSale,
    'payment_sales_fk',
    failures,
  );
  const { rows: paymentAfterDelete } = await client.query(`
    SELECT
      (SELECT count(*)::integer FROM public.sales WHERE transno = $1) AS sales,
      (SELECT count(*)::integer FROM public.payment WHERE transno = $1) AS payments
  `, [paymentSale]);
  report(
    'rejected payment-linked DELETE preserves both rows',
    paymentAfterDelete[0].sales === 1 && paymentAfterDelete[0].payments === 1,
    `sales=${paymentAfterDelete[0].sales}, payments=${paymentAfterDelete[0].payments}`,
    failures,
  );
  await client.query(
    "UPDATE public.sales SET status = 'Inactive' WHERE transno = $1",
    [paymentSale],
  );
  const { rows: softDeletedPaymentSale } = await client.query(`
    SELECT s.status,
      (SELECT count(*)::integer FROM public.payment WHERE transno = s.transno) AS payments
    FROM public.sales AS s
    WHERE s.transno = $1
  `, [paymentSale]);
  report(
    'soft-deleting a sale preserves its payment row',
    softDeletedPaymentSale[0]?.status === 'Inactive'
      && softDeletedPaymentSale[0]?.payments === 1,
    `status=${softDeletedPaymentSale[0]?.status}, payments=${softDeletedPaymentSale[0]?.payments}`,
    failures,
  );
  await expectSalesDeleteRestricted(
    client,
    'soft-deleted sale with payment still rejects physical DELETE',
    paymentSale,
    'payment_sales_fk',
    failures,
  );

  return { transnos: [detailSale, paymentSale], paymentOrno };
}

async function activeSalesTotal(client) {
  const { rows } = await client.query(`
    SELECT COALESCE(SUM(sd.quantity * effective_price.unitprice), 0)::numeric(12, 2) AS total
    FROM sales s
    JOIN salesdetail sd ON sd.transno = s.transno AND sd.status = 'Active'
    LEFT JOIN LATERAL (
      SELECT ph.unitprice
      FROM pricehist ph
      WHERE ph.prodcode = sd.prodcode
        AND ph.effdate <= s.salesdate
        AND ph.status = 'Active'
      ORDER BY ph.effdate DESC
      LIMIT 1
    ) effective_price ON true
    WHERE s.status = 'Active'
  `);
  return Number(rows[0].total);
}

async function main() {
  const config = databaseConfig();
  requireDevelopmentTarget(config);
  const client = new Client(config);
  const failures = [];
  let salesDeleteFixtures;
  await client.connect();
  try {
    await client.query('BEGIN');

    const beforeTotal = await activeSalesTotal(client);
    report('active sales total before tests', beforeTotal === 884.5, `expected 884.50, got ${beforeTotal.toFixed(2)}`, failures);

    const { rows: roleRows } = await client.query(`
      SELECT role_id, name FROM public.role
      WHERE name IN ('Admin', 'User') AND status = 'Active'
      ORDER BY name
    `);
    if (roleRows.length !== 2) {
      throw new Error('The active Admin and User roles must be seeded before running this verifier.');
    }
    const roleIds = new Map(roleRows.map((row) => [row.name, row.role_id]));
    const adminResult = await client.query(
      `INSERT INTO public.app_user (first_name, last_name, email, role_id)
       VALUES ('Task 04', 'Verifier', $1, $2) RETURNING user_id`,
      [`s2-dba-04-admin-${randomUUID()}@example.test`, roleIds.get('Admin')],
    );
    const adminId = String(adminResult.rows[0].user_id);
    const userResult = await client.query(
      `INSERT INTO public.app_user (first_name, last_name, email, role_id)
       VALUES ('Task 04', 'User', $1, $2) RETURNING user_id`,
      [`s2-dba-04-user-${randomUUID()}@example.test`, roleIds.get('User')],
    );
    const userId = String(userResult.rows[0].user_id);
    await client.query("SELECT set_config('app.actor_user_id', $1, true)", [adminId]);
    await client.query("SELECT set_config('app.username', 'Task 04 Verifier', true)");

    salesDeleteFixtures = await verifySalesDeleteRestrictions(client, failures);

    const { rows: customerCounts } = await client.query(
      'SELECT * FROM public.count_customer_children($1)',
      ['C-001'],
    );
    report(
      'C-001 helper reports blocking active sales',
      Number(customerCounts[0].active_sales) === 1 && customerCounts[0].delete_blocked,
      `active_sales=${customerCounts[0].active_sales}, delete_blocked=${customerCounts[0].delete_blocked}`,
      failures,
    );
    await expectRejected(
      client,
      'C-001 soft delete blocked with count',
      "UPDATE public.customer SET status = 'Inactive' WHERE custno = 'C-001'",
      [],
      'PZ001',
      '1 active sale.',
      failures,
    );

    const { rows: productCounts } = await client.query(
      'SELECT * FROM public.count_product_children($1)',
      ['P-001'],
    );
    report(
      'P-001 helper reports blocking active sale lines',
      Number(productCounts[0].active_salesdetail_lines) === 4
        && Number(productCounts[0].active_price_history) === 2
        && productCounts[0].delete_blocked,
      `active_lines=${productCounts[0].active_salesdetail_lines}, active_prices=${productCounts[0].active_price_history}, delete_blocked=${productCounts[0].delete_blocked}`,
      failures,
    );
    await expectRejected(
      client,
      'P-001 soft delete blocked by active sale lines',
      "UPDATE public.product SET status = 'Inactive' WHERE prodcode = 'P-001'",
      [],
      'PZ001',
      '4 active sale-detail lines',
      failures,
    );

    const { rows: customerLinksBefore } = await client.query(`
      SELECT
        (SELECT count(*)::integer FROM public.sales WHERE custno = 'C-004') AS sales,
        (SELECT count(*)::integer FROM public.salesdetail sd JOIN public.sales s USING (transno)
         WHERE s.custno = 'C-004') AS sale_lines,
        (SELECT count(*)::integer FROM public.payment pm JOIN public.sales s USING (transno)
         WHERE s.custno = 'C-004') AS payments
    `);
    const { rows: inactiveCustomerCounts } = await client.query(
      'SELECT * FROM public.count_customer_children($1)',
      ['C-004'],
    );
    report(
      'C-004 helper allows delete when only inactive sales exist',
      Number(inactiveCustomerCounts[0].active_sales) === 0
        && !inactiveCustomerCounts[0].delete_blocked,
      `active_sales=${inactiveCustomerCounts[0].active_sales}, delete_blocked=${inactiveCustomerCounts[0].delete_blocked}`,
      failures,
    );
    await client.query("UPDATE public.customer SET status = 'Active' WHERE custno = 'C-004'");
    await client.query("UPDATE public.customer SET status = 'Inactive' WHERE custno = 'C-004'");
    const { rows: deletedCustomer } = await client.query(
      "SELECT status, stamp FROM public.customer WHERE custno = 'C-004'",
    );
    const { rows: deleteAudit } = await client.query(`
      SELECT action, action_by FROM public.audit_log
      WHERE table_name = 'customer' AND record_key = 'C-004'
      ORDER BY audit_id DESC LIMIT 1
    `);
    report(
      'C-004 allowed delete records DELETED actor stamp and audit',
      deletedCustomer[0].status === 'Inactive'
        && deletedCustomer[0].stamp.startsWith('DELETED Task 04 Verifier ')
        && deleteAudit.length === 1
        && deleteAudit[0].action === 'DELETE'
        && deleteAudit[0].action_by === 'Task 04 Verifier',
      `status=${deletedCustomer[0].status}, stamp=${deletedCustomer[0].stamp}, audit_by=${deleteAudit[0] && deleteAudit[0].action_by}`,
      failures,
    );
    await expectRejected(
      client,
      'physical DELETE customer rejected',
      "DELETE FROM public.customer WHERE custno = 'C-004'",
      [],
      'P0001',
      'Physical deletion',
      failures,
    );
    await expectRejected(
      client,
      'restoring T-004 while C-004 is inactive rejected',
      "UPDATE public.sales SET status = 'Active' WHERE transno = 'T-004'",
      [],
      'PZ002',
      'requires an active customer C-004',
      failures,
    );

    await client.query("UPDATE public.customer SET status = 'Active' WHERE custno = 'C-004'");
    const { rows: restoredCustomer } = await client.query(
      "SELECT status, stamp FROM public.customer WHERE custno = 'C-004'",
    );
    const { rows: restoreAudit } = await client.query(`
      SELECT action, action_by FROM public.audit_log
      WHERE table_name = 'customer' AND record_key = 'C-004'
      ORDER BY audit_id DESC LIMIT 1
    `);
    const { rows: customerLinksAfter } = await client.query(`
      SELECT
        (SELECT count(*)::integer FROM public.sales WHERE custno = 'C-004') AS sales,
        (SELECT count(*)::integer FROM public.salesdetail sd JOIN public.sales s USING (transno)
         WHERE s.custno = 'C-004') AS sale_lines,
        (SELECT count(*)::integer FROM public.payment pm JOIN public.sales s USING (transno)
         WHERE s.custno = 'C-004') AS payments
    `);
    report(
      'C-004 restore preserves links and records RESTORED actor',
      restoredCustomer[0].status === 'Active'
        && restoredCustomer[0].stamp.startsWith('RESTORED Task 04 Verifier ')
        && restoreAudit.length === 1
        && restoreAudit[0].action === 'RESTORE'
        && restoreAudit[0].action_by === 'Task 04 Verifier'
        && JSON.stringify(customerLinksBefore[0]) === JSON.stringify(customerLinksAfter[0]),
      `status=${restoredCustomer[0].status}, sales/lines/payments=${customerLinksAfter[0].sales}/${customerLinksAfter[0].sale_lines}/${customerLinksAfter[0].payments}`,
      failures,
    );

    await client.query(`
      INSERT INTO public.product (prodcode, description, unit)
      VALUES ('P-900', 'Task 04 price test', 'box')
    `);
    await client.query(`
      INSERT INTO public.pricehist (effdate, prodcode, unitprice)
      VALUES (CURRENT_DATE, 'P-900', 1.25)
    `);
    const { rows: priceOnlyCounts } = await client.query(
      'SELECT * FROM public.count_product_children($1)',
      ['P-900'],
    );
    await client.query("UPDATE public.product SET status = 'Inactive' WHERE prodcode = 'P-900'");
    const { rows: keptPrice } = await client.query(`
      SELECT
        (SELECT count(*)::integer FROM public.pricehist
         WHERE prodcode = 'P-900' AND status = 'Active') AS stored_active_prices,
        (SELECT count(*)::integer FROM public.pricehist_active
         WHERE prodcode = 'P-900') AS visible_prices
    `);
    report(
      'product with prices can be deleted without cascading',
      Number(priceOnlyCounts[0].active_salesdetail_lines) === 0
        && Number(priceOnlyCounts[0].active_price_history) === 1
        && !priceOnlyCounts[0].delete_blocked
        && keptPrice[0].stored_active_prices === 1
        && keptPrice[0].visible_prices === 0,
      `active_lines=${priceOnlyCounts[0].active_salesdetail_lines}, prices=${keptPrice[0].stored_active_prices}, visible_while_parent_inactive=${keptPrice[0].visible_prices}`,
      failures,
    );
    await expectRejected(
      client,
      'physical DELETE product rejected',
      "DELETE FROM public.product WHERE prodcode = 'P-900'",
      [],
      'P0001',
      'Physical deletion',
      failures,
    );
    await client.query("UPDATE public.product SET status = 'Active' WHERE prodcode = 'P-900'");
    const { rows: visibleRestoredPrice } = await client.query(`
      SELECT count(*)::integer AS count FROM public.pricehist_active WHERE prodcode = 'P-900'
    `);
    report(
      'restoring product reveals its unchanged active price',
      visibleRestoredPrice[0].count === 1,
      `visible prices=${visibleRestoredPrice[0].count}`,
      failures,
    );

    await client.query(`
      INSERT INTO public.product (prodcode, description, unit)
      VALUES ('P-901', 'Task 04 child restore test', 'kg')
    `);
    await client.query(`
      INSERT INTO public.pricehist (effdate, prodcode, unitprice)
      VALUES (CURRENT_DATE, 'P-901', 2.00)
    `);
    await client.query(`
      UPDATE public.pricehist SET status = 'Inactive'
      WHERE prodcode = 'P-901' AND effdate = CURRENT_DATE
    `);
    await client.query("UPDATE public.product SET status = 'Inactive' WHERE prodcode = 'P-901'");
    await expectRejected(
      client,
      'restoring price history while product is inactive rejected',
      `UPDATE public.pricehist SET status = 'Active'
       WHERE prodcode = 'P-901' AND effdate = CURRENT_DATE`,
      [],
      'PZ002',
      'requires an active product',
      failures,
    );
    await client.query("UPDATE public.product SET status = 'Active' WHERE prodcode = 'P-901'");
    await client.query(`
      UPDATE public.pricehist SET status = 'Active'
      WHERE prodcode = 'P-901' AND effdate = CURRENT_DATE
    `);
    report('price history restore succeeds after product restore', true, '', failures);

    await client.query(`
      UPDATE public.salesdetail SET status = 'Inactive'
      WHERE transno = 'T-004' AND prodcode = 'P-003'
    `);
    await expectRejected(
      client,
      'restoring sale line while T-004 is inactive rejected',
      `UPDATE public.salesdetail SET status = 'Active'
       WHERE transno = 'T-004' AND prodcode = 'P-003'`,
      [],
      'PZ002',
      'requires an active sale',
      failures,
    );
    await client.query("UPDATE public.payment SET status = 'Inactive' WHERE orno = 'PM-004'");
    await expectRejected(
      client,
      'restoring payment while T-004 is inactive rejected',
      "UPDATE public.payment SET status = 'Active' WHERE orno = 'PM-004'",
      [],
      'PZ002',
      'requires an active sale T-004',
      failures,
    );

    await client.query("SELECT set_config('app.actor_user_id', $1, true)", [userId]);
    await expectRejected(
      client,
      'User cannot inspect delete-check counts',
      'SELECT * FROM public.count_customer_children($1)',
      ['C-001'],
      '42501',
      'Only Admin or Superadmin',
      failures,
    );
    await expectRejected(
      client,
      'User cannot delete customer even if UI exposes the action',
      "UPDATE public.customer SET status = 'Inactive' WHERE custno = 'C-005'",
      [],
      'PZ004',
      'Only Admin or Superadmin',
      failures,
    );
    await expectRejected(
      client,
      'User cannot delete product even if UI exposes the action',
      "UPDATE public.product SET status = 'Inactive' WHERE prodcode = 'P-005'",
      [],
      'PZ004',
      'Only Admin or Superadmin',
      failures,
    );
    await client.query("SELECT set_config('app.actor_user_id', $1, true)", [adminId]);

    const transactionTotal = await activeSalesTotal(client);
    report(
      'active sales total remains unchanged inside test transaction',
      transactionTotal === 884.5,
      `expected 884.50, got ${transactionTotal.toFixed(2)}`,
      failures,
    );
    await client.query('ROLLBACK');

    const afterTotal = await activeSalesTotal(client);
    const { rows: rollbackRows } = await client.query(`
      SELECT
        (SELECT count(*)::integer FROM public.customer
         WHERE custno = 'C-004' AND status = 'Inactive') AS c004_inactive,
        (SELECT count(*)::integer FROM public.product
         WHERE prodcode IN ('P-900', 'P-901')) AS test_products
    `);
    const { rows: salesDeleteRollbackRows } = await client.query(`
      SELECT
        (SELECT count(*)::integer FROM public.sales
         WHERE transno = ANY($1::varchar[])) AS sales,
        (SELECT count(*)::integer FROM public.salesdetail
         WHERE transno = ANY($1::varchar[])) AS details,
        (SELECT count(*)::integer FROM public.payment
         WHERE transno = ANY($1::varchar[]) OR orno = $2) AS payments
    `, [salesDeleteFixtures.transnos, salesDeleteFixtures.paymentOrno]);
    report('active sales total after rollback', afterTotal === 884.5, `expected 884.50, got ${afterTotal.toFixed(2)}`, failures);
    report(
      'sales delete test fixtures rolled back',
      salesDeleteRollbackRows[0].sales === 0
        && salesDeleteRollbackRows[0].details === 0
        && salesDeleteRollbackRows[0].payments === 0,
      `sales=${salesDeleteRollbackRows[0].sales}, details=${salesDeleteRollbackRows[0].details}, payments=${salesDeleteRollbackRows[0].payments}`,
      failures,
    );
    report(
      'all verifier writes rolled back',
      rollbackRows[0].c004_inactive === 1 && rollbackRows[0].test_products === 0,
      `C-004 inactive=${rollbackRows[0].c004_inactive}, test products=${rollbackRows[0].test_products}`,
      failures,
    );
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve the original database error if the transaction already ended.
    }
    throw error;
  } finally {
    await client.end();
  }

  if (failures.length > 0) {
    throw new Error(`Delete-check verification failed: ${failures.join(', ')}.`);
  }
}

main().catch((error) => {
  console.error(`Delete-check verification failed: ${error.message}`);
  process.exitCode = 1;
});
