'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { connect, databaseConfig, requireDevelopmentTarget } = require('./lib/database');

const ROOT = path.resolve(__dirname, '../..');
const SEED_FILE = path.join(ROOT, 'db', 'seeds', 'hope', '001_hr_demo.sql');

async function main() {
  const config = databaseConfig();
  requireDevelopmentTarget(config);
  const seedSql = await fs.readFile(SEED_FILE, 'utf8');
  const client = await connect(config);
  try {
    await client.query('BEGIN');
    try {
      await client.query(seedSql);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw new Error(`HR demo seed failed: ${error.message}`, { cause: error });
    }
  } finally {
    await client.end();
  }
  console.log(
    'HR demo seed complete: 4 departments, 7 jobs, 7 employees, 13 job-history entries, ' +
      '2 linked demo accounts, and 16 HR permission assignments.',
  );
  console.log('No passwords were created. Use the existing development setup-link flow if login access is needed.');
}

main().catch((error) => {
  console.error(`HR demo seed command failed: ${error.message}`);
  process.exitCode = 1;
});
