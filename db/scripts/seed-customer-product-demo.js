'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const { connect, databaseConfig, requireDevelopmentTarget } = require('./lib/database');

const ROOT = path.resolve(__dirname, '../..');
const DEMO_SEED_FILE = path.join(ROOT, 'db', 'seeds', 'demo', '001_customer_product_demo.sql');

async function setDemoActor(client, action) {
  const { rows } = await client.query(`
    SELECT u.user_id, u.first_name, u.last_name
    FROM public.app_user AS u
    JOIN public.role AS r ON r.role_id = u.role_id
    WHERE u.status = 'Active'
      AND NOT u.is_blocked
      AND r.status = 'Active'
      AND r.name IN ('Admin', 'Superadmin')
    ORDER BY CASE r.name WHEN 'Superadmin' THEN 0 ELSE 1 END, u.user_id
    LIMIT 1
  `);
  if (rows.length === 0) {
    throw new Error(
      'An active Admin or Superadmin is required. Run npm run db:seed:demo or the team user seed first.',
    );
  }
  await client.query("SELECT set_config('app.actor_user_id', $1, true)", [String(rows[0].user_id)]);
  await client.query(
    "SELECT set_config('app.username', $1, true)",
    [`${action} ${rows[0].first_name} ${rows[0].last_name}`],
  );
}

async function transaction(client, action) {
  await client.query('BEGIN');
  try {
    await setDemoActor(client, action);
    if (action === 'Demo seed by') {
      const contents = await fs.readFile(DEMO_SEED_FILE, 'utf8');
      await client.query(contents);
    } else {
      await client.query(`
        UPDATE public.pricehist
        SET status = 'Inactive',
            stamp = 'DELETED Demo Reset ' ||
              to_char(clock_timestamp() AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH12:MI AM')
        WHERE prodcode BETWEEN 'P-006' AND 'P-025'
          AND status = 'Active'
      `);
      await client.query(`
        UPDATE public.product
        SET status = 'Inactive',
            stamp = 'DELETED Demo Reset ' ||
              to_char(clock_timestamp() AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH12:MI AM')
        WHERE prodcode BETWEEN 'P-006' AND 'P-025'
          AND status = 'Active'
      `);
      await client.query(`
        UPDATE public.customer
        SET status = 'Inactive',
            stamp = 'DELETED Demo Reset ' ||
              to_char(clock_timestamp() AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH12:MI AM')
        WHERE custno BETWEEN 'C-006' AND 'C-025'
          AND status = 'Active'
      `);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function confirmReset(database) {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  let answer;
  try {
    answer = await rl.question(
      `This soft-deactivates only demo codes C-006..C-025 and P-006..P-025 in "${database}". Type the database name to continue: `,
    );
  } finally {
    rl.close();
  }
  if (answer !== database) {
    throw new Error('Demo reset cancelled: confirmation did not match the database name.');
  }
}

async function main() {
  const command = process.argv[2] || 'seed';
  if (!['seed', 'reset'].includes(command) || process.argv.length > 3) {
    throw new Error('Usage: node db/scripts/seed-customer-product-demo.js [seed|reset]');
  }

  const config = databaseConfig();
  requireDevelopmentTarget(config);
  if (command === 'reset') await confirmReset(config.database);

  const client = await connect(config);
  try {
    await transaction(client, command === 'seed' ? 'Demo seed by' : 'Demo reset by');
  } finally {
    await client.end();
  }
  if (command === 'seed') {
    console.log('Customer/product demo seed complete: 20 customers, 20 products, 39 price-history rows.');
  } else {
    console.log(`Customer/product demo rows softly deactivated in "${config.database}".`);
  }
}

main().catch((error) => {
  console.error(`Customer/product demo command failed: ${error.message}`);
  process.exitCode = 1;
});
