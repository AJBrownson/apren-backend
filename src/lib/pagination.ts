import { z } from 'zod';
import { PAGINATION } from '../config/constants.js';
import { AppError } from './errors.js';

/**
 * Opaque cursor pagination (API.md conventions): `?limit=20&cursor=<opaque>`,
 * response `{ data, nextCursor }`. The cursor carries the keyset of the last row
 * so the next page starts exactly after it.
 */
const cursorPayloadSchema = z.object({
  k: z.union([z.string(), z.number()]),
  id: z.string().min(1),
});

export type CursorPayload = z.infer<typeof cursorPayloadSchema>;

export interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

export interface LimitOptions {
  readonly defaultLimit?: number;
  readonly maxLimit?: number;
}

export function parseLimit(raw: unknown, options: LimitOptions = {}): number {
  const defaultLimit = options.defaultLimit ?? PAGINATION.DEFAULT_LIMIT;
  const maxLimit = options.maxLimit ?? PAGINATION.MAX_LIMIT;

  if (raw === undefined || raw === null || raw === '') {
    return defaultLimit;
  }

  const parsed = typeof raw === 'number' ? raw : Number(raw);

  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new AppError('VALIDATION_ERROR', 400, { parameter: 'limit' });
  }

  return Math.min(parsed, maxLimit);
}

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(raw: string): CursorPayload {
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw new AppError('VALIDATION_ERROR', 400, { parameter: 'cursor' });
  }

  const parsed = cursorPayloadSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', 400, { parameter: 'cursor' });
  }
  return parsed.data;
}

/**
 * Builds a page from rows fetched with `limit + 1` (the extra row signals that
 * another page exists) and the keyset of the last returned row.
 */
export function buildPage<T>(
  rows: readonly T[],
  limit: number,
  cursorOf: (row: T) => CursorPayload,
): Page<T> {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : [...rows];

  if (!hasMore) {
    return { data, nextCursor: null };
  }

  const lastRow = data[data.length - 1]!;
  return { data, nextCursor: encodeCursor(cursorOf(lastRow)) };
}
