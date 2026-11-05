import { pino, type Logger } from 'pino';
import { config, type LogLevel } from '../config/env.js';

/**
 * Never log secrets or full personal data (AGENTS.md rule 20). Paystack signatures,
 * tokens, cookies, bank details and email addresses are redacted at the logger level
 * so a careless log call cannot leak them.
 */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-paystack-signature"]',
  'res.headers["set-cookie"]',
  'password',
  '*.password',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.refresh_token',
  '*.secret',
  '*.secretKey',
  '*.apiKey',
  '*.serviceRoleKey',
  '*.pin',
  '*.signature',
  '*.bankAccountNumber',
  'accountNumber',
  '*.accountNumber',
  'req.body.accountNumber',
  'req.body.bankAccountNumber',
  '*.authorizationUrl',
  'email',
  '*.email',
] as const;

export interface LoggerOptions {
  readonly level?: LogLevel;
  readonly service?: string;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  return pino({
    level: options.level ?? config.logLevel,
    base: { service: options.service ?? 'seven-api' },
    redact: { paths: [...REDACT_PATHS], censor: '[redacted]' },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}

export const logger: Logger = createLogger();
