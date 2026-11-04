/**
 * Money helpers. All money in business logic is `bigint` kobo (AGENTS.md rule 5).
 * Floats and `number` are used only at the API boundary, through this module.
 */
export const MAX_SAFE_KOBO: bigint = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Serializes kobo for the API. Throws instead of silently losing precision if a
 * value would exceed the safe integer range.
 */
export function toApiKobo(amountKobo: bigint): number {
  if (amountKobo > MAX_SAFE_KOBO || amountKobo < -MAX_SAFE_KOBO) {
    throw new RangeError(`Kobo value ${amountKobo.toString()} exceeds the safe integer range`);
  }
  return Number(amountKobo);
}

/** Parses kobo from an API boundary into the internal `bigint`. Rejects floats and negatives. */
export function fromApiKobo(amountKobo: number): bigint {
  if (!Number.isSafeInteger(amountKobo)) {
    throw new RangeError(`Kobo value ${amountKobo} is not a safe integer`);
  }
  if (amountKobo < 0) {
    throw new RangeError(`Kobo value ${amountKobo} must not be negative`);
  }
  return BigInt(amountKobo);
}

/** Sums kobo amounts without ever going through `number`. */
export function sumKobo(amounts: readonly bigint[]): bigint {
  return amounts.reduce<bigint>((total, amount) => total + amount, 0n);
}
