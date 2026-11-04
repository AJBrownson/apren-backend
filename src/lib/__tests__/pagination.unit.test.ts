import { describe, expect, it } from 'vitest';
import { PAGINATION } from '../../config/constants.js';
import { AppError } from '../errors.js';
import { buildPage, decodeCursor, encodeCursor, parseLimit } from '../pagination.js';

describe('pagination', () => {
  it('defaults the limit when none is given', () => {
    expect(parseLimit(undefined)).toBe(PAGINATION.DEFAULT_LIMIT);
    expect(parseLimit('')).toBe(PAGINATION.DEFAULT_LIMIT);
  });

  it('accepts a numeric limit and clamps it to the maximum', () => {
    expect(parseLimit('5')).toBe(5);
    expect(parseLimit(5)).toBe(5);
    expect(parseLimit(5000)).toBe(PAGINATION.MAX_LIMIT);
  });

  it('rejects limits that are not positive integers', () => {
    for (const value of ['0', '-2', '2.5', 'abc']) {
      expect(() => parseLimit(value)).toThrow(AppError);
    }
  });

  it('round trips a cursor payload', () => {
    const cursor = encodeCursor({ k: 1_765_000_000, id: 'e0f1d0b7-4f4b-4f4b-9f4b-4f4b4f4b4f4b' });
    expect(decodeCursor(cursor)).toEqual({
      k: 1_765_000_000,
      id: 'e0f1d0b7-4f4b-4f4b-9f4b-4f4b4f4b4f4b',
    });
  });

  it('rejects a cursor that was not produced by us', () => {
    expect(() => decodeCursor('not-base64-%%%')).toThrow(AppError);
    expect(() => decodeCursor(Buffer.from('{"k":1}').toString('base64url'))).toThrow(AppError);
  });

  it('reports a next cursor only when there is another page', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const cursorOf = (row: { id: string }) => ({ k: row.id, id: row.id });

    const firstPage = buildPage(rows, 2, cursorOf);
    expect(firstPage.data).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(decodeCursor(firstPage.nextCursor as string)).toEqual({ k: 'b', id: 'b' });

    const lastPage = buildPage(rows.slice(0, 2), 2, cursorOf);
    expect(lastPage.data).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(lastPage.nextCursor).toBeNull();
  });

  it('returns an empty page without a cursor when there are no rows', () => {
    expect(buildPage([], 20, (row: unknown) => ({ k: 0, id: String(row) }))).toEqual({
      data: [],
      nextCursor: null,
    });
  });
});
