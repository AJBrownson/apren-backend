import { z } from 'zod';
import { diffStayDays, isValidStayDate } from '../../lib/time.js';
import {
  bookingMode,
  detailsDtoSchema,
  listingLocale,
  listingVertical,
} from '../listings/listings.schemas.js';
import {
  AI_SEARCH_LIMITS,
  SEARCH_SORT_OPTIONS,
  type InterpretedSearchFilters,
} from './search.types.js';

export const searchSortSchema = z.enum(SEARCH_SORT_OPTIONS);

const stayDateStringSchema = z
  .string()
  .trim()
  .refine((val) => isValidStayDate(val), {
    message: 'Expected a valid calendar date YYYY-MM-DD',
  });

function parseQueryInt(min: number, max: number) {
  return z
    .union([z.number(), z.string()])
    .transform((raw, ctx) => {
      const value = typeof raw === 'number' ? raw : Number(raw.trim());
      if (!Number.isSafeInteger(value) || value < min || value > max) {
        ctx.addIssue({
          code: 'custom',
          message: `Expected an integer between ${min} and ${max}`,
        });
        return z.NEVER;
      }
      return value;
    });
}

const queryAmenitiesSchema = z
  .union([z.string(), z.array(z.string())])
  .transform((raw, ctx) => {
    const parts = Array.isArray(raw)
      ? raw.flatMap((entry) => entry.split(','))
      : raw.split(',');
    const trimmed = parts.map((item) => item.trim()).filter((item) => item !== '');
    if (trimmed.length > 30) {
      ctx.addIssue({
        code: 'custom',
        message: 'Too many amenities specified',
      });
      return z.NEVER;
    }
    for (const item of trimmed) {
      if (item.length > 40) {
        ctx.addIssue({
          code: 'custom',
          message: 'Amenity name exceeds maximum length of 40 characters',
        });
        return z.NEVER;
      }
    }
    return [...new Set(trimmed)];
  });

/** `GET /v1/listings` query parameters (API.md, PRD SE-1 to SE-5). */
export const searchListingsQuerySchema = z
  .object({
    vertical: listingVertical.optional(),
    state: z.string().trim().min(1).max(80).optional(),
    city: z.string().trim().min(1).max(80).optional(),
    q: z.string().trim().min(1).max(200).optional(),
    checkIn: stayDateStringSchema.optional(),
    checkOut: stayDateStringSchema.optional(),
    date: stayDateStringSchema.optional(),
    guests: parseQueryInt(1, 100).optional(),
    rooms: parseQueryInt(1, 50).optional(),
    minPriceKobo: parseQueryInt(0, Number.MAX_SAFE_INTEGER).optional(),
    maxPriceKobo: parseQueryInt(0, Number.MAX_SAFE_INTEGER).optional(),
    amenities: queryAmenitiesSchema.optional(),
    sort: searchSortSchema.optional(),
    limit: z.union([z.string(), z.number()]).optional(),
    cursor: z.string().trim().min(1).optional(),
    lang: z.string().optional(),
  })
  .strict()
  .superRefine((query, ctx) => {
    if ((query.checkIn === undefined) !== (query.checkOut === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['checkIn'],
        message: 'checkIn and checkOut must be provided together',
      });
      return;
    }

    if (query.checkIn !== undefined && query.checkOut !== undefined) {
      if (query.checkOut <= query.checkIn) {
        ctx.addIssue({
          code: 'custom',
          path: ['checkOut'],
          message: 'checkOut must be after checkIn',
        });
        return;
      }
      if (diffStayDays(query.checkIn, query.checkOut) > 366) {
        ctx.addIssue({
          code: 'custom',
          path: ['checkOut'],
          message: 'Stay window cannot exceed 366 nights',
        });
      }
    }

    if (
      query.minPriceKobo !== undefined &&
      query.maxPriceKobo !== undefined &&
      query.minPriceKobo > query.maxPriceKobo
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxPriceKobo'],
        message: 'maxPriceKobo must be greater than or equal to minPriceKobo',
      });
    }
  });

export type SearchListingsQuery = z.infer<typeof searchListingsQuerySchema>;

/** `POST /v1/search/ai` request body. */
export const aiSearchBodySchema = z
  .object({
    query: z.string().trim().min(2).max(500),
    lang: z.string().trim().min(1).max(20).optional(),
  })
  .strict();

export type AiSearchBodyInput = z.infer<typeof aiSearchBodySchema>;

const HOSTILE_SQL_PATTERN =
  /(?:--|\/\*|\*\/|;|\b(?:DROP\s+TABLE|UNION\s+(?:ALL\s+)?SELECT|DELETE\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|ALTER\s+TABLE|EXEC(?:UTE)?\s+|xp_cmdshell)\b|\bOR\s+['"]?1['"]?\s*=\s*['"]?1\b)/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isSafeModelText(value: string): boolean {
  return !hasControlChar(value) && !HOSTILE_SQL_PATTERN.test(value);
}

const safeModelString = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen)
    .refine((val) => isSafeModelText(val), {
      message: 'Unsafe text in model output',
    });

/**
 * Strict schema for untrusted OpenAI search filter output (ARCHITECTURE.md 10).
 * Rejects extra keys, wrong types, negative numbers, invalid dates, and hostile SQL tokens.
 */
export const aiModelOutputSchema = z
  .object({
    vertical: listingVertical.nullable().optional(),
    state: safeModelString(80).nullable().optional(),
    city: safeModelString(80).nullable().optional(),
    q: safeModelString(200).nullable().optional(),
    checkIn: stayDateStringSchema.nullable().optional(),
    checkOut: stayDateStringSchema.nullable().optional(),
    date: stayDateStringSchema.nullable().optional(),
    guests: z.number().int().min(0).max(10_000).nullable().optional(),
    rooms: z.number().int().min(0).max(10_000).nullable().optional(),
    minPriceKobo: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().optional(),
    maxPriceKobo: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().optional(),
    amenities: z
      .array(safeModelString(40).refine((s) => s.length >= 1))
      .max(50)
      .nullable()
      .optional(),
    sort: searchSortSchema.nullable().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const hasCheckIn = val.checkIn !== undefined && val.checkIn !== null;
    const hasCheckOut = val.checkOut !== undefined && val.checkOut !== null;
    if (hasCheckIn !== hasCheckOut) {
      ctx.addIssue({
        code: 'custom',
        path: ['checkIn'],
        message: 'checkIn and checkOut must be provided together',
      });
      return;
    }

    if (hasCheckIn && hasCheckOut) {
      if (val.checkOut! <= val.checkIn!) {
        ctx.addIssue({
          code: 'custom',
          path: ['checkOut'],
          message: 'checkOut must be after checkIn',
        });
        return;
      }
      if (diffStayDays(val.checkIn!, val.checkOut!) > 366) {
        ctx.addIssue({
          code: 'custom',
          path: ['checkOut'],
          message: 'Stay window cannot exceed 366 nights',
        });
      }
    }

    if (
      val.minPriceKobo !== undefined &&
      val.minPriceKobo !== null &&
      val.maxPriceKobo !== undefined &&
      val.maxPriceKobo !== null &&
      val.minPriceKobo > val.maxPriceKobo
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxPriceKobo'],
        message: 'minPriceKobo cannot exceed maxPriceKobo',
      });
    }
  });

export type AiModelOutput = z.infer<typeof aiModelOutputSchema>;

function clampInt(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Clamps numeric model fields into safe business bounds and normalizes optional/blank
 * fields to canonical `null` / `[]` values (ARCHITECTURE.md 10).
 */
export function clampAndNormalizeAiFilters(
  parsed: AiModelOutput,
  resolvedLocation: { readonly state: string | null; readonly city: string | null },
): InterpretedSearchFilters {
  const guests =
    parsed.guests === undefined || parsed.guests === null
      ? null
      : clampInt(parsed.guests, AI_SEARCH_LIMITS.MIN_GUESTS, AI_SEARCH_LIMITS.MAX_GUESTS);

  const rooms =
    parsed.rooms === undefined || parsed.rooms === null
      ? null
      : clampInt(parsed.rooms, AI_SEARCH_LIMITS.MIN_ROOMS, AI_SEARCH_LIMITS.MAX_ROOMS);

  const minPriceKobo =
    parsed.minPriceKobo === undefined || parsed.minPriceKobo === null
      ? null
      : clampInt(
          parsed.minPriceKobo,
          AI_SEARCH_LIMITS.MIN_PRICE_KOBO,
          AI_SEARCH_LIMITS.MAX_PRICE_KOBO,
        );

  const maxPriceKobo =
    parsed.maxPriceKobo === undefined || parsed.maxPriceKobo === null
      ? null
      : clampInt(
          parsed.maxPriceKobo,
          AI_SEARCH_LIMITS.MIN_PRICE_KOBO,
          AI_SEARCH_LIMITS.MAX_PRICE_KOBO,
        );

  const qTrimmed = parsed.q?.trim() ?? '';
  const amenities = [...new Set(parsed.amenities ?? [])].slice(
    0,
    AI_SEARCH_LIMITS.MAX_AMENITIES,
  );

  return {
    vertical: parsed.vertical ?? null,
    state: resolvedLocation.state,
    city: resolvedLocation.city,
    q: qTrimmed === '' ? null : qTrimmed,
    checkIn: parsed.checkIn ?? null,
    checkOut: parsed.checkOut ?? null,
    date: parsed.date ?? null,
    guests,
    rooms,
    minPriceKobo,
    maxPriceKobo,
    amenities,
    sort: parsed.sort ?? 'relevance',
  };
}

/** Normalizes an AI search sentence for the 10-minute query cache. */
export function normalizeAiSearchCacheKey(today: string, query: string): string {
  return `${today}:${query.trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

// ---------- Response Schemas (for contract tests) ----------

export const searchListingItemSchema = z.object({
  id: z.uuid(),
  slug: z.string().min(1),
  vertical: listingVertical,
  bookingMode: bookingMode,
  state: z.string().min(1),
  city: z.string().min(1),
  area: z.string().nullable(),
  amenities: z.array(z.string()),
  acceptsPoints: z.boolean(),
  maxPointsPercent: z.number().int(),
  ratingAvg: z.number(),
  ratingCount: z.number().int(),
  coverImageUrl: z.url().nullable(),
  priceFromKobo: z.number().int().min(0).nullable(),
  translation: z.object({
    locale: listingLocale,
    name: z.string().min(1),
    description: z.string().min(1),
    isFallback: z.boolean(),
  }),
  partner: z.object({
    id: z.uuid(),
    businessName: z.string().min(1),
  }),
  details: detailsDtoSchema.nullable(),
});

export const searchListingsResponseSchema = z.object({
  data: z.array(searchListingItemSchema),
  nextCursor: z.string().nullable(),
});

export const interpretedSearchFiltersSchema = z.object({
  vertical: listingVertical.nullable(),
  state: z.string().nullable(),
  city: z.string().nullable(),
  q: z.string().nullable(),
  checkIn: stayDateStringSchema.nullable(),
  checkOut: stayDateStringSchema.nullable(),
  date: stayDateStringSchema.nullable(),
  guests: z.number().int().min(1).max(50).nullable(),
  rooms: z.number().int().min(1).max(20).nullable(),
  minPriceKobo: z.number().int().min(0).nullable(),
  maxPriceKobo: z.number().int().min(0).nullable(),
  amenities: z.array(z.string()),
  sort: searchSortSchema,
});

export const aiSearchResponseSchema = z.object({
  data: z.object({
    interpretedFilters: interpretedSearchFiltersSchema,
    results: z.array(searchListingItemSchema),
    nextCursor: z.string().nullable(),
  }),
});
