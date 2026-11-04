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
