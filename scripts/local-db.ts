import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Local PostgreSQL for development and tests.
 *
 * Creates an isolated cluster in `.pgdata` using the PostgreSQL binaries already
 * installed on the machine. It does not touch an existing system-wide server.
 *
 *   npm run db:local:init
 *   npm run db:local:start
 *   npm run db:local:stop
 *   npm run db:local:status
 *
 * Environment overrides: PG_BIN, PG_DATA_DIR, PG_PORT, PG_ROLE, PG_PASSWORD.
 */

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const dataDir = resolve(process.env.PG_DATA_DIR ?? join(repoRoot, '.pgdata'));
const port = process.env.PG_PORT ?? '55432';
const role = process.env.PG_ROLE ?? 'seven';
const password = process.env.PG_PASSWORD ?? 'seven';
const databases = ['seven_dev', 'seven_test'];

function findBinDir(): string {
  if (process.env.PG_BIN !== undefined && process.env.PG_BIN.trim() !== '') {
    return resolve(process.env.PG_BIN);
  }

  if (process.platform === 'win32') {
    const root = 'C:\\Program Files\\PostgreSQL';
    if (existsSync(root)) {
      const versions = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
        .map((entry) => entry.name)
        .sort((a, b) => Number(b) - Number(a));
      for (const version of versions) {
        const candidate = join(root, version, 'bin');
        if (existsSync(join(candidate, 'pg_ctl.exe'))) {
          return candidate;
        }
      }
    }
  }

  return '';
}

const binDir = findBinDir();

function tool(name: string): string {
  const executable = process.platform === 'win32' ? `${name}.exe` : name;
  return binDir === '' ? executable : join(binDir, executable);
}

interface RunOptions {
  readonly capture?: boolean;
  readonly allowFailure?: boolean;
}

function run(name: string, args: string[], options: RunOptions = {}) {
  const result = spawnSync(tool(name), args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: options.capture === true ? 'pipe' : 'inherit',
  });
  if (result.error !== undefined) {
    throw new Error(`${name} failed to start: ${result.error.message}`);
  }
  if (options.allowFailure !== true && result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`${name} exited with ${String(result.status)}${output ? `\n${output}` : ''}`);
  }
  return result;
}

function isInitialized(): boolean {
  return existsSync(join(dataDir, 'PG_VERSION'));
}

function isRunning(): boolean {
  const result = run('pg_ctl', ['-D', dataDir, 'status'], { capture: true, allowFailure: true });
  return result.status === 0;
}

function waitForReady(): void {
  const result = spawnSync(tool('pg_isready'), ['-h', '127.0.0.1', '-p', port, '-t', '30'], {
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(
      `Postgres did not become ready on 127.0.0.1:${port}. See ${join(dataDir, 'postgres.log')}.`,
    );
  }
}

function configureCluster(): void {
  const configPath = join(dataDir, 'postgresql.conf');
  const current = readFileSync(configPath, 'utf8');
  if (current.includes('# seven-local-db settings')) {
    return;
  }
  appendFileSync(
    configPath,
    [
      '',
      '# seven-local-db settings',
      `port = ${port}`,
      "listen_addresses = '127.0.0.1'",
      '',
    ].join('\n'),
  );
}

function psql(sql: string, database = 'postgres'): string {
  const output = run(
    'psql',
    [
      '-h',
      '127.0.0.1',
      '-p',
      port,
      '-U',
      'postgres',
      '-d',
      database,
      '-v',
      'ON_ERROR_STOP=1',
      '-tAc',
      sql,
    ],
    { capture: true },
  ).stdout;
  return typeof output === 'string' ? output.trim() : '';
}

function start(): void {
  if (!isInitialized()) {
    throw new Error(`No local cluster at ${dataDir}. Run: npm run db:local:init`);
  }
  if (isRunning()) {
    process.stdout.write(`Postgres already running on 127.0.0.1:${port}.\n`);
    return;
  }
  run('pg_ctl', [
    '-D',
    dataDir,
    '-l',
    join(dataDir, 'postgres.log'),
    '-w',
    '-t',
    '60',
    'start',
  ]);
  waitForReady();
  process.stdout.write(`Postgres running on 127.0.0.1:${port}.\n`);
}

function stop(): void {
  if (!isInitialized() || !isRunning()) {
    process.stdout.write('Postgres is not running.\n');
    return;
  }
  run('pg_ctl', ['-D', dataDir, '-m', 'fast', '-w', '-t', '60', 'stop']);
  process.stdout.write('Postgres stopped.\n');
}

function init(): void {
  if (!isInitialized()) {
    process.stdout.write(`Initializing local cluster in ${dataDir}...\n`);
    run('initdb', [
      '-D',
      dataDir,
      '-U',
      'postgres',
      '-A',
      'trust',
      '--encoding=UTF8',
      '--locale=C',
    ]);
    configureCluster();
  } else {
    process.stdout.write(`Local cluster already initialized in ${dataDir}.\n`);
  }

  start();

  const roleExists = psql(`select 1 from pg_roles where rolname = '${role}'`) === '1';
  if (!roleExists) {
    psql(`create role "${role}" login password '${password}'`);
    process.stdout.write(`Created role ${role}.\n`);
  }

  for (const database of databases) {
    const exists = psql(`select 1 from pg_database where datname = '${database}'`) === '1';
    if (!exists) {
      psql(`create database "${database}" owner "${role}"`);
      process.stdout.write(`Created database ${database}.\n`);
    }
  }

  process.stdout.write(
    [
      '',
      'Local Postgres is ready. DATABASE_URL and TEST_DATABASE_URL:',
      `  postgresql://${role}:${password}@127.0.0.1:${port}/seven_dev`,
      `  postgresql://${role}:${password}@127.0.0.1:${port}/seven_test`,
      '',
    ].join('\n'),
  );
}

function status(): void {
  if (!isInitialized()) {
    process.stdout.write(`No local cluster at ${dataDir}. Run: npm run db:local:init\n`);
    return;
  }
  if (isRunning()) {
    process.stdout.write(`Postgres running on 127.0.0.1:${port}.\n`);
  } else {
    process.stdout.write(`Postgres stopped. Data: ${dataDir}\n`);
  }
}

const command = process.argv[2];

try {
  if (command === 'init') {
    init();
  } else if (command === 'start') {
    start();
  } else if (command === 'stop') {
    stop();
  } else if (command === 'status') {
    status();
  } else {
    process.stderr.write('Usage: npm run db:local:<init|start|stop|status>\n');
    process.exitCode = 1;
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
