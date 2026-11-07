/**
 * The one source of "now" for business logic (AGENTS.md rule 16). Services call
 * `clock.now()` so tests can move time instead of sleeping (TESTING.md 4).
 */
export interface Clock {
  now(): Date;
  nowIso(): string;
  /** Freezes time. Tests call this instead of waiting. */
  setTime(instant: Date | string | number): void;
  /** Moves frozen time forward, or starts from the current time. */
  advance(milliseconds: number): void;
  /** Returns to the real wall clock. */
  reset(): void;
}

let frozenTimeMs: number | null = null;

function toMilliseconds(instant: Date | string | number): number {
  const milliseconds =
    instant instanceof Date
      ? instant.getTime()
      : typeof instant === 'number'
        ? instant
        : Date.parse(instant);

  if (!Number.isFinite(milliseconds)) {
    throw new TypeError(`Invalid instant passed to clock: ${String(instant)}`);
  }
  return milliseconds;
}

export const LAGOS_TIME_ZONE = 'Africa/Lagos';

export const STAY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const lagosDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: LAGOS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Formats a `@db.Date` value (stored at 00:00:00Z) as `YYYY-MM-DD`.
 */
export function toStayDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Parses a `YYYY-MM-DD` calendar date into a UTC midnight `Date` suitable for
 * `@db.Date` columns. Rejects impossible calendar dates such as `2026-02-30`.
 */
export function parseStayDate(value: string): Date {
  const trimmed = value.trim();
  if (!STAY_DATE_PATTERN.test(trimmed)) {
    throw new RangeError(`Invalid stay date (expected YYYY-MM-DD): ${value}`);
  }
  const date = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || toStayDateString(date) !== trimmed) {
    throw new RangeError(`Invalid calendar date: ${value}`);
  }
  return date;
}

export function isValidStayDate(value: string): boolean {
  try {
    parseStayDate(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Current calendar date (`YYYY-MM-DD`) in `Africa/Lagos` (AGENTS.md rule 16).
 */
export function todayInLagos(now: Date = clock.now()): string {
  return lagosDateFormatter.format(now);
}

/**
 * Adds a number of calendar days to a `YYYY-MM-DD` date string.
 */
export function addStayDays(dateStr: string, days: number): string {
  const date = parseStayDate(dateStr);
  date.setUTCDate(date.getUTCDate() + days);
  return toStayDateString(date);
}

/**
 * Number of calendar days from `from` to `to` (`to - from`).
 */
export function diffStayDays(from: string, to: string): number {
  const start = parseStayDate(from).getTime();
  const end = parseStayDate(to).getTime();
  return Math.round((end - start) / 86_400_000);
}

/**
 * Inclusive list of `Date` values (`00:00:00.000Z`) for every day in `[from, to]`.
 */
export function stayDatesInclusive(from: string, to: string): Date[] {
  const count = diffStayDays(from, to);
  if (count < 0) {
    throw new RangeError(`Stay date range has from (${from}) after to (${to})`);
  }
  const dates: Date[] = [];
  for (let offset = 0; offset <= count; offset += 1) {
    dates.push(parseStayDate(addStayDays(from, offset)));
  }
  return dates;
}

/**
 * UTC instants bounding a calendar date range `[from, to]` in `Africa/Lagos` (UTC+1).
 */
export function lagosDayBounds(fromDate: string, toDate: string = fromDate): {
  readonly start: Date;
  readonly end: Date;
} {
  parseStayDate(fromDate);
  parseStayDate(toDate);
  const start = new Date(`${fromDate}T00:00:00.000+01:00`);
  const end = new Date(`${toDate}T23:59:59.999+01:00`);
  return { start, end };
}

export const clock: Clock = {
  now(): Date {
    return new Date(frozenTimeMs ?? Date.now());
  },
  nowIso(): string {
    return this.now().toISOString();
  },
  setTime(instant): void {
    frozenTimeMs = toMilliseconds(instant);
  },
  advance(milliseconds): void {
    frozenTimeMs = (frozenTimeMs ?? Date.now()) + milliseconds;
  },
  reset(): void {
    frozenTimeMs = null;
  },
};
