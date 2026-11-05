import 'dotenv/config';
import { z } from 'zod';
import { parseEnv } from '../src/config/env.js';
import { AdminService } from '../src/modules/admin/admin.service.js';
import { AuditService } from '../src/modules/admin/audit.service.js';
import { prisma } from '../src/lib/prisma.js';
import { createProviders } from '../src/providers/index.js';

/**
 * Creates an admin. Admins are never created by an endpoint (ARCHITECTURE.md 8).
 *
 *   npm run admin:create -- --email owner@example.com --name "Owner Name" --role SUPER
 *
 * With `--auth-user-id`, an existing Supabase user is promoted. Without it, the
 * script creates an email-confirmed user with no password; they sign in by magic link.
 * Re-running for an existing admin only re-asserts the role claim.
 */

const cliSchema = z
  .object({
    email: z.email(),
    name: z.string().trim().min(1).max(120),
    role: z.enum(['SUPER', 'REVIEWER', 'FINANCE', 'SUPPORT']).default('SUPER'),
    'auth-user-id': z.uuid().optional(),
  })
  .strict();

type CliArgs = z.infer<typeof cliSchema>;

function parseFlags(argv: readonly string[]): Record<string, string> {
  const flags: Record<string, string> = {};

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === undefined || !argument.startsWith('--')) {
      throw new Error(`Unexpected argument: ${String(argument)}`);
    }

    const body = argument.slice(2);
    const equals = body.indexOf('=');
    if (equals !== -1) {
      flags[body.slice(0, equals)] = body.slice(equals + 1);
      continue;
    }

    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for --${body}`);
    }
    flags[body] = value;
    index += 1;
  }

  return flags;
}

function usage(): string {
  return [
    'Usage:',
    '  npm run admin:create -- --email <email> --name "<full name>" [--role SUPER|REVIEWER|FINANCE|SUPPORT] [--auth-user-id <uuid>]',
    '',
    'Options:',
    '  --email         Email address of the admin (required).',
    '  --name          Full name shown in the admin app (required).',
    '  --role          AdminRole, defaults to SUPER.',
    '  --auth-user-id  Promote an existing Supabase auth user instead of creating one.',
  ].join('\n');
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  const args: CliArgs = cliSchema.parse(parseFlags(argv));
  const config = parseEnv();
  if (config.isTest) {
    throw new Error('Refusing to create an admin while NODE_ENV=test');
  }

  try {
    const providers = createProviders(config);
    const audit = new AuditService(prisma);
    const admins = new AdminService(prisma, providers, audit);

    const result = await admins.createAdmin({
      email: args.email,
      fullName: args.name,
      role: args.role,
      ...(args['auth-user-id'] === undefined ? {} : { authUserId: args['auth-user-id'] }),
    });

    process.stdout.write(
      `${JSON.stringify(
        {
          adminId: result.admin.id,
          authUserId: result.authUserId,
          email: result.admin.email,
          role: result.admin.role,
          created: result.created,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof z.ZodError
      ? error.issues.map((issue) => `${issue.path.join('.') || '(args)'}: ${issue.message}`).join('; ')
      : error instanceof Error
        ? error.message
        : String(error);
  process.stderr.write(`create-admin failed: ${message}\n`);
  process.exitCode = 1;
});
