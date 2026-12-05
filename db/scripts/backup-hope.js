'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { connect, databaseConfig, requireDevelopmentTarget } = require('./lib/database');

const ROOT = path.resolve(__dirname, '../..');
const PROTECTED_DATABASES = new Set(['postgres', 'template0', 'template1']);
const APPLICATION_MIGRATIONS = new Set([
  '001_customer_product_active_views.sql',
  '002_dev07_price_history.sql',
  '003_dev07_price_history_restore.sql',
]);
const DATABASE_NAME_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;

function usage() {
  return [
    'Usage:',
    '  npm run db:hope:backup [-- --output <archive-path>]',
    '  npm run db:hope:restore -- --input <archive-path> --target-db <new-database-name>',
  ].join('\n');
}

function parseOptions(args, allowedOptions) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    if (!allowedOptions.has(option)) {
      throw new Error(`Unknown option "${option}".\n${usage()}`);
    }
    if (Object.hasOwn(options, option)) {
      throw new Error(`Option "${option}" may only be specified once.`);
    }
    const value = args[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`Option "${option}" requires a value.\n${usage()}`);
    }
    options[option] = value;
    index += 1;
  }
  return options;
}

function postgresTool(name) {
  const executable = `${name}${process.platform === 'win32' ? '.exe' : ''}`;
  if (process.env.PG_BIN_DIR) {
    return path.join(path.resolve(process.env.PG_BIN_DIR), executable);
  }
  return executable;
}

function toolEnvironment(password) {
  return {
    ...process.env,
    PGPASSWORD: password,
    PGSSLMODE: (process.env.DB_SSL || 'disable').toLowerCase(),
  };
}

function runTool(name, args, { password, suppressStdout = false }) {
  const executable = postgresTool(name);
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      env: toolEnvironment(password),
      stdio: ['ignore', suppressStdout ? 'ignore' : 'inherit', 'inherit'],
      windowsHide: true,
    });

    child.once('error', (error) => {
      reject(new Error(
        `Could not start ${name}. Install PostgreSQL client tools or set PG_BIN_DIR. ${error.message}`,
        { cause: error },
      ));
    });
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(
        `${name} exited with ${signal ? `signal ${signal}` : `code ${code}`}.`,
      ));
    });
  });
}

async function assertHopeDatabase(config) {
  const client = await connect(config);
  try {
    const catalog = await client.query(`
      SELECT
        to_regclass('public.schema_migrations') IS NOT NULL AS has_migrations,
        to_regclass('public.employee') IS NOT NULL AS has_employee,
        to_regclass('public.job') IS NOT NULL AS has_job,
        to_regclass('public.department') IS NOT NULL AS has_department,
        to_regclass('public.jobhistory') IS NOT NULL AS has_jobhistory
    `);
    const schema = catalog.rows[0];
    if (!schema.has_migrations || !schema.has_employee || !schema.has_job
      || !schema.has_department || !schema.has_jobhistory) {
      throw new Error(`Database "${config.database}" is not a migrated HOPE database.`);
    }

    const migrations = await client.query('SELECT filename FROM public.schema_migrations');
    const filenames = migrations.rows.map((row) => row.filename);
    if (!filenames.includes('001_hope_base_tables.sql')
      || filenames.some((filename) => APPLICATION_MIGRATIONS.has(filename))) {
      throw new Error(`Database "${config.database}" is not in the standalone HOPE migration stream.`);
    }
  } finally {
    await client.end();
  }
}

function developmentConfig() {
  const config = databaseConfig();
  requireDevelopmentTarget(config);
  if (PROTECTED_DATABASES.has(config.database.toLowerCase())) {
    throw new Error(`Refusing to use protected PostgreSQL database "${config.database}".`);
  }
  return config;
}

function connectionArguments(config) {
  return [
    '--host', config.host,
    '--port', String(config.port),
    '--username', config.user,
    '--no-password',
  ];
}

function adminCredentials() {
  const user = process.env.DB_RESET_USER;
  const password = process.env.DB_RESET_PASSWORD;
  if (!user || password === undefined) {
    throw new Error(
      'Restore requires DB_RESET_USER and DB_RESET_PASSWORD so it can create a new database without overwriting an existing one.',
    );
  }
  return { user, password };
}

async function backup(options) {
  const config = developmentConfig();
  await assertHopeDatabase(config);

  const timestamp = new Date().toISOString().replace(/[-:.]/g, '');
  const output = path.resolve(
    ROOT,
    options['--output'] || path.join('db', 'backups', `hope-${timestamp}.dump`),
  );
  const directory = path.dirname(output);
  await fs.mkdir(directory, { recursive: true });
  try {
    await fs.access(output);
    throw new Error(`Backup output "${output}" already exists; backups are never overwritten.`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const temporary = `${output}.${process.pid}.${crypto.randomUUID()}.partial`;
  let temporaryCreated = false;
  let outputCreated = false;
  try {
    const temporaryHandle = await fs.open(temporary, 'wx');
    temporaryCreated = true;
    await temporaryHandle.close();

    await runTool('pg_dump', [
      ...connectionArguments(config),
      '--dbname', config.database,
      '--format', 'custom',
      '--no-owner',
      '--file', temporary,
    ], { password: config.password });

    const dumpStat = await fs.stat(temporary);
    if (dumpStat.size === 0) {
      throw new Error('pg_dump produced an empty archive.');
    }
    await runTool('pg_restore', ['--list', temporary], {
      password: config.password,
      suppressStdout: true,
    });

    const outputHandle = await fs.open(output, 'wx');
    outputCreated = true;
    await outputHandle.close();
    await fs.copyFile(temporary, output);
    const outputStat = await fs.stat(output);
    if (outputStat.size !== dumpStat.size) {
      throw new Error('Published backup size does not match the verified temporary archive.');
    }
  } catch (error) {
    if (outputCreated) {
      try {
        await fs.rm(output, { force: true });
      } catch (cleanupError) {
        throw new Error(
          `Backup failed and partial output "${output}" could not be removed: ${cleanupError.message}`,
          { cause: error },
        );
      }
    }
    throw error;
  } finally {
    if (temporaryCreated) {
      await fs.rm(temporary, { force: true });
    }
  }

  console.log(`Verified custom-format HOPE backup created: ${output}`);
}

function validateDatabaseName(name) {
  if (!DATABASE_NAME_PATTERN.test(name) || PROTECTED_DATABASES.has(name)) {
    throw new Error('Target database name must be a non-protected PostgreSQL identifier (letters, digits, underscores).');
  }
  return name;
}

function resolveArchive(input) {
  const archive = path.resolve(process.cwd(), input);
  return fs.stat(archive).then((stat) => {
    if (!stat.isFile() || stat.size === 0) {
      throw new Error(`Backup archive "${archive}" must be a non-empty file.`);
    }
    return archive;
  });
}

async function restore(options) {
  if (!options['--input'] || !options['--target-db']) {
    throw new Error(`Restore requires --input and --target-db.\n${usage()}`);
  }

  const config = developmentConfig();
  const targetDatabase = validateDatabaseName(options['--target-db']);
  if (targetDatabase === config.database) {
    throw new Error('Restore target must differ from DB_NAME; existing databases are never overwritten.');
  }
  const archive = await resolveArchive(options['--input']);
  const admin = adminCredentials();

  await runTool('pg_restore', ['--list', archive], {
    password: config.password,
    suppressStdout: true,
  });

  const adminConfig = { ...config, user: admin.user };
  await runTool('createdb', [
    ...connectionArguments(adminConfig),
    '--owner', config.user,
    '--template', 'template0',
    targetDatabase,
  ], { password: admin.password });

  try {
    await runTool('pg_restore', [
      ...connectionArguments(config),
      '--dbname', targetDatabase,
      '--exit-on-error',
      '--single-transaction',
      '--no-owner',
      archive,
    ], { password: config.password });
    await assertHopeDatabase({ ...config, database: targetDatabase });
  } catch (error) {
    try {
      await runTool('dropdb', [
        ...connectionArguments(adminConfig),
        targetDatabase,
      ], { password: admin.password });
    } catch (cleanupError) {
      throw new Error(
        `Restore failed (${error.message}); cleanup of newly created database "${targetDatabase}" also failed (${cleanupError.message}).`,
        { cause: error },
      );
    }
    throw error;
  }

  console.log(`HOPE backup restored and verified in new database "${targetDatabase}".`);
  console.log('The configured source database was not modified.');
}

async function main() {
  const command = process.argv[2];
  if (command === 'backup') {
    return backup(parseOptions(process.argv.slice(3), new Set(['--output'])));
  }
  if (command === 'restore') {
    return restore(parseOptions(process.argv.slice(3), new Set(['--input', '--target-db'])));
  }
  throw new Error(usage());
}

main().catch((error) => {
  console.error(`HOPE backup/restore failed: ${error.message}`);
  process.exitCode = 1;
});
