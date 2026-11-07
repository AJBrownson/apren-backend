import { z } from 'zod';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import type { Locale } from '../../lib/i18n.js';
import { toApiKobo } from '../../lib/money.js';
import { buildPage, decodeCursor, parseLimit, type CursorPayload, type Page } from '../../lib/pagination.js';
import { addStayDays, clock, diffStayDays, lagosDayBounds, todayInLagos } from '../../lib/time.js';
import type { OpenAiProvider } from '../../providers/openai/openai.provider.js';
import type { ListingDetailsDto } from '../listings/listings.schemas.js';
import type { LocationsService } from '../locations/locations.service.js';
import {
  aiModelOutputSchema,
  clampAndNormalizeAiFilters,
  normalizeAiSearchCacheKey,
  type AiSearchBodyInput,
  type SearchListingsQuery,
} from './search.schemas.js';
import {
  AI_SEARCH_LIMITS,
  type AiSearchCallerContext,
  type AiSearchResultDto,
  type InterpretedSearchFilters,
  type SearchListingItemDto,
  type SearchServiceOptions,
  type SearchSort,
} from './search.types.js';

interface CandidateRow {
  readonly id: string;
  readonly effectivePriceKobo: bigint | null;
  readonly sortScore: string;
}

interface CacheEntry {
  readonly filters: InterpretedSearchFilters;
  readonly expiresAtMs: number;
}

interface WindowBucket {
  count: number;
  resetAtMs: number;
}

interface DailyBucket {
  day: string;
  count: number;
}

const listingHydrationInclude = {
  translations: true,
  partner: true,
  stayDetails: true,
  diningDetails: true,
  experienceDetails: true,
} satisfies Prisma.ListingInclude;

type HydratedListing = Prisma.ListingGetPayload<{
  include: typeof listingHydrationInclude;
}>;

const ORDER_BY_FRAGMENT: Readonly<Record<SearchSort, Prisma.Sql>> = {
  relevance: Prisma.sql`c.sort_score DESC, c."id" ASC`,
  rating: Prisma.sql`c.sort_score DESC, c."id" ASC`,
  price_asc: Prisma.sql`c.effective_price_kobo ASC NULLS LAST, c."id" ASC`,
  price_desc: Prisma.sql`c.effective_price_kobo DESC NULLS LAST, c."id" ASC`,
};

function decimalToNumber(value: unknown): number {
  if (value === null || value === undefined) {
    return 0;
  }
  return Number(value);
}

function toDetailsDto(row: HydratedListing): ListingDetailsDto | null {
  if (row.vertical === 'STAY') {
    return row.stayDetails === null
      ? null
      : {
          propertyType: row.stayDetails.propertyType,
          checkInTime: row.stayDetails.checkInTime,
          checkOutTime: row.stayDetails.checkOutTime,
          starRating: row.stayDetails.starRating,
        };
  }
  if (row.vertical === 'DINING') {
    return row.diningDetails === null
      ? null
      : {
          cuisine: row.diningDetails.cuisine,
          priceRange: row.diningDetails.priceRange,
          maxPartySize: row.diningDetails.maxPartySize,
          reservationPointsCost: row.diningDetails.reservationPointsCost,
        };
  }
  return row.experienceDetails === null
    ? null
    : {
        category: row.experienceDetails.category,
        durationMins: row.experienceDetails.durationMins,
        meetingPoint: row.experienceDetails.meetingPoint,
        minAge: row.experienceDetails.minAge,
      };
}

function toSearchItemDto(
  row: HydratedListing,
  effectivePriceKobo: bigint | null,
  locale: Locale,
): SearchListingItemDto {
  const requested = row.translations.find((t) => t.locale === locale);
  const english = row.translations.find((t) => t.locale === 'en');
  const chosen =
    requested !== undefined &&
    requested.name.trim() !== '' &&
    requested.description.trim() !== ''
      ? requested
      : english;

  if (chosen === undefined) {
    throw new AppError('INTERNAL_ERROR');
  }

  return {
    id: row.id,
    slug: row.slug,
    vertical: row.vertical,
    bookingMode: row.bookingMode,
    state: row.state,
    city: row.city,
    area: row.area,
    amenities: row.amenities,
    acceptsPoints: row.acceptsPoints,
    maxPointsPercent: row.maxPointsPercent,
    ratingAvg: decimalToNumber(row.ratingAvg),
    ratingCount: row.ratingCount,
    coverImageUrl: row.coverImageUrl,
    priceFromKobo: effectivePriceKobo === null ? null : toApiKobo(effectivePriceKobo),
    translation: {
      locale: chosen.locale,
      name: chosen.name,
      description: chosen.description,
      isFallback: chosen.locale !== locale,
    },
    partner: {
      id: row.partner.id,
      businessName: row.partner.businessName,
    },
    details: toDetailsDto(row),
  };
}

function invalidCursorError(): AppError {
  return new AppError('VALIDATION_ERROR', 400, { parameter: 'cursor' });
}

function buildCursorCondition(sort: SearchSort, rawCursor: string | undefined): Prisma.Sql {
  if (rawCursor === undefined) {
    return Prisma.sql`true`;
  }

  const decoded = decodeCursor(rawCursor);
  if (!z.uuid().safeParse(decoded.id).success) {
    throw invalidCursorError();
  }

  const keyStr = String(decoded.k);
  const prefix = `${sort}:`;
  if (!keyStr.startsWith(prefix)) {
    throw invalidCursorError();
  }
  const valuePart = keyStr.slice(prefix.length);

  if (sort === 'relevance' || sort === 'rating') {
    const score = Number(valuePart);
    if (!Number.isFinite(score)) {
      throw invalidCursorError();
    }
    const scoreFormatted = score.toFixed(6);
    return Prisma.sql`(
      c.sort_score < ${scoreFormatted}::numeric(12, 6)
      OR (c.sort_score = ${scoreFormatted}::numeric(12, 6) AND c."id" > ${decoded.id}::uuid)
    )`;
  }

  if (valuePart === 'null') {
    return Prisma.sql`(c.effective_price_kobo IS NULL AND c."id" > ${decoded.id}::uuid)`;
  }

  if (!/^\d+$/.test(valuePart)) {
    throw invalidCursorError();
  }
  const cursorPrice = BigInt(valuePart);

  if (sort === 'price_asc') {
    return Prisma.sql`(
      c.effective_price_kobo > ${cursorPrice}::bigint
      OR (c.effective_price_kobo = ${cursorPrice}::bigint AND c."id" > ${decoded.id}::uuid)
      OR c.effective_price_kobo IS NULL
    )`;
  }

  return Prisma.sql`(
    c.effective_price_kobo < ${cursorPrice}::bigint
    OR (c.effective_price_kobo = ${cursorPrice}::bigint AND c."id" > ${decoded.id}::uuid)
    OR c.effective_price_kobo IS NULL
  )`;
}

function encodeCandidateCursor(sort: SearchSort, row: CandidateRow): CursorPayload {
  if (sort === 'relevance' || sort === 'rating') {
    return {
      k: `${sort}:${row.sortScore}`,
      id: row.id,
    };
  }
  const priceToken =
    row.effectivePriceKobo === null ? 'null' : row.effectivePriceKobo.toString();
  return {
    k: `${sort}:${priceToken}`,
    id: row.id,
  };
}

/**
 * Search module (ARCHITECTURE.md 4, 10; PRD SE-1 to SE-5).
 * Reads only; owns no tables. Uses parameterized queries exclusively.
 */
export class SearchService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly userWindowBuckets = new Map<string, WindowBucket>();
  private readonly ipWindowBuckets = new Map<string, WindowBucket>();
  private readonly userDailyBuckets = new Map<string, DailyBucket>();

  private cacheTtlMs: number;
  private rateLimitWindowMs: number;
  private rateLimitPerUserMax: number;
  private rateLimitPerIpMax: number;
  private dailyUserCap: number;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly openai: OpenAiProvider,
    private readonly locations: LocationsService,
    options: SearchServiceOptions = {},
  ) {
    this.cacheTtlMs = options.cacheTtlMs ?? AI_SEARCH_LIMITS.CACHE_TTL_MS;
    this.rateLimitWindowMs =
      options.rateLimitWindowMs ?? AI_SEARCH_LIMITS.RATE_LIMIT_WINDOW_MS;
    this.rateLimitPerUserMax =
      options.rateLimitPerUserMax ?? AI_SEARCH_LIMITS.RATE_LIMIT_PER_USER_MAX;
    this.rateLimitPerIpMax =
      options.rateLimitPerIpMax ?? AI_SEARCH_LIMITS.RATE_LIMIT_PER_IP_MAX;
    this.dailyUserCap = options.dailyUserCap ?? AI_SEARCH_LIMITS.DAILY_USER_CAP;
  }

  /** Allows tests to reconfigure AI search limits and clears in-memory buckets/cache. */
  configureAiSearchLimits(options: SearchServiceOptions = {}): void {
    this.cacheTtlMs = options.cacheTtlMs ?? AI_SEARCH_LIMITS.CACHE_TTL_MS;
    this.rateLimitWindowMs =
      options.rateLimitWindowMs ?? AI_SEARCH_LIMITS.RATE_LIMIT_WINDOW_MS;
    this.rateLimitPerUserMax =
      options.rateLimitPerUserMax ?? AI_SEARCH_LIMITS.RATE_LIMIT_PER_USER_MAX;
    this.rateLimitPerIpMax =
      options.rateLimitPerIpMax ?? AI_SEARCH_LIMITS.RATE_LIMIT_PER_IP_MAX;
    this.dailyUserCap = options.dailyUserCap ?? AI_SEARCH_LIMITS.DAILY_USER_CAP;
    this.resetAiState();
  }

  resetAiState(): void {
    this.cache.clear();
    this.userWindowBuckets.clear();
    this.ipWindowBuckets.clear();
    this.userDailyBuckets.clear();
  }

  /** `GET /v1/listings`: filtered, availability-aware, full-text + trigram search. */
  async search(
    query: SearchListingsQuery,
    locale: Locale = 'en',
  ): Promise<Page<SearchListingItemDto>> {
    const limit = parseLimit(query.limit);
    const sort: SearchSort = query.sort ?? 'relevance';
    const cursorCondition = buildCursorCondition(sort, query.cursor);
    const orderByClause = ORDER_BY_FRAGMENT[sort];

    const vertical = query.vertical ?? null;
    const state = query.state ?? null;
    const city = query.city ?? null;
    const q = query.q ?? null;
    const amenities = (query.amenities ?? []).map((item) => item.toLowerCase());
    const hasAmenities = amenities.length > 0;

    let hasDateWindow = false;
    let stayStart = '1970-01-01';
    let stayEnd = '1970-01-02';
    let stayNights = 1;
    let windowStart = new Date(0);
    let windowEnd = new Date(0);

    if (query.checkIn !== undefined && query.checkOut !== undefined) {
      hasDateWindow = true;
      stayStart = query.checkIn;
      stayEnd = query.checkOut;
      stayNights = diffStayDays(query.checkIn, query.checkOut);
      windowStart = lagosDayBounds(query.checkIn).start;
      windowEnd = lagosDayBounds(query.checkOut).end;
    } else if (query.date !== undefined) {
      hasDateWindow = true;
      stayStart = query.date;
      stayEnd = addStayDays(query.date, 1);
      stayNights = 1;
      const bounds = lagosDayBounds(query.date);
      windowStart = bounds.start;
      windowEnd = bounds.end;
    }

    const guests = query.guests ?? null;
    const rooms = query.rooms ?? null;
    const effectiveGuests = query.guests ?? 1;
    const effectiveRooms = query.rooms ?? 1;
    const minPriceKobo =
      query.minPriceKobo === undefined ? null : BigInt(query.minPriceKobo);
    const maxPriceKobo =
      query.maxPriceKobo === undefined ? null : BigInt(query.maxPriceKobo);

    const requireStayRoomTypeMatch =
      hasDateWindow ||
      guests !== null ||
      rooms !== null ||
      minPriceKobo !== null ||
      maxPriceKobo !== null;

    const requireExperienceSessionMatch =
      hasDateWindow ||
      guests !== null ||
      minPriceKobo !== null ||
      maxPriceKobo !== null;

    const candidateRows = await this.prisma.$queryRaw<CandidateRow[]>(Prisma.sql`
      WITH candidate_listings AS (
        SELECT
          l."id",
          CASE
            WHEN l."vertical" = 'STAY' THEN stay_avail.effective_price_kobo
            WHEN l."vertical" = 'DINING' THEN 0::bigint
            ELSE exp_avail.effective_price_kobo
          END AS effective_price_kobo,
          ROUND(
            (CASE
              WHEN ${sort}::text = 'rating' OR ${q}::text IS NULL THEN l."ratingAvg"::numeric
              ELSE COALESCE(txt.score, 0)::numeric
            END),
            6
          )::numeric(12, 6) AS sort_score
        FROM "Listing" l
        INNER JOIN "Partner" p ON p."id" = l."partnerId"
        LEFT JOIN "DiningDetails" dd ON dd."listingId" = l."id"
        LEFT JOIN LATERAL (
          SELECT
            MAX(
              (CASE
                WHEN lt."searchVector" @@ websearch_to_tsquery('simple', ${q}::text)
                  THEN ts_rank_cd(lt."searchVector", websearch_to_tsquery('simple', ${q}::text)) * 2.0
                ELSE 0.0
              END)
              + GREATEST(
                  similarity(lt."name", ${q}::text),
                  word_similarity(${q}::text, lt."name")
                )
            ) AS score,
            BOOL_OR(
              lt."searchVector" @@ websearch_to_tsquery('simple', ${q}::text)
              OR GREATEST(
                   similarity(lt."name", ${q}::text),
                   word_similarity(${q}::text, lt."name")
                 ) >= 0.3
              OR word_similarity(${q}::text, lt."description") >= 0.45
            ) AS matched
          FROM "ListingTranslation" lt
          WHERE lt."listingId" = l."id"
            AND ${q}::text IS NOT NULL
        ) txt ON true
        LEFT JOIN LATERAL (
          SELECT
            COUNT(*)::int AS matching_count,
            MIN(rt_candidates.rt_price_kobo) AS effective_price_kobo
          FROM (
            SELECT
              CASE
                WHEN ${hasDateWindow}::boolean THEN (
                  SELECT MIN(ri."priceKobo")
                  FROM "RoomInventory" ri
                  WHERE ri."roomTypeId" = rt."id"
                    AND ri."date" >= ${stayStart}::date
                    AND ri."date" < ${stayEnd}::date
                )
                ELSE rt."basePriceKobo"
              END AS rt_price_kobo
            FROM "RoomType" rt
            WHERE l."vertical" = 'STAY'
              AND rt."listingId" = l."id"
              AND rt."isActive" = true
              AND rt."maxGuests" * ${effectiveRooms}::int >= ${effectiveGuests}::int
              AND (
                CASE
                  WHEN ${hasDateWindow}::boolean THEN (
                    SELECT
                      COUNT(*) FILTER (
                        WHERE ri."closed" = false
                          AND ri."totalUnits" - ri."bookedUnits" >= ${effectiveRooms}::int
                      ) = ${stayNights}::int
                      AND (${minPriceKobo}::bigint IS NULL OR BOOL_AND(ri."priceKobo" >= ${minPriceKobo}::bigint))
                      AND (${maxPriceKobo}::bigint IS NULL OR BOOL_AND(ri."priceKobo" <= ${maxPriceKobo}::bigint))
                    FROM "RoomInventory" ri
                    WHERE ri."roomTypeId" = rt."id"
                      AND ri."date" >= ${stayStart}::date
                      AND ri."date" < ${stayEnd}::date
                  )
                  ELSE (
                    rt."totalUnits" >= ${effectiveRooms}::int
                    AND (${minPriceKobo}::bigint IS NULL OR rt."basePriceKobo" >= ${minPriceKobo}::bigint)
                    AND (${maxPriceKobo}::bigint IS NULL OR rt."basePriceKobo" <= ${maxPriceKobo}::bigint)
                  )
                END
              )
          ) rt_candidates
        ) stay_avail ON l."vertical" = 'STAY'
        LEFT JOIN LATERAL (
          SELECT
            COUNT(*)::int AS matching_count,
            MIN(es."priceKobo") AS effective_price_kobo
          FROM "ExperienceSession" es
          WHERE l."vertical" = 'EXPERIENCE'
            AND es."listingId" = l."id"
            AND es."closed" = false
            AND es."capacity" - es."bookedSeats" >= ${effectiveGuests}::int
            AND (
              NOT ${hasDateWindow}::boolean
              OR (es."startsAt" >= ${windowStart} AND es."startsAt" <= ${windowEnd})
            )
            AND (${minPriceKobo}::bigint IS NULL OR es."priceKobo" >= ${minPriceKobo}::bigint)
            AND (${maxPriceKobo}::bigint IS NULL OR es."priceKobo" <= ${maxPriceKobo}::bigint)
        ) exp_avail ON l."vertical" = 'EXPERIENCE'
        WHERE l."status" = 'APPROVED'
          AND l."deletedAt" IS NULL
          AND p."status" = 'VERIFIED'
          AND EXISTS (
            SELECT 1
            FROM "ListingTranslation" lt_en
            WHERE lt_en."listingId" = l."id"
              AND lt_en."locale" = 'en'
          )
          AND (${vertical}::"Vertical" IS NULL OR l."vertical" = ${vertical}::"Vertical")
          AND (${state}::text IS NULL OR LOWER(l."state") = LOWER(${state}::text))
          AND (${city}::text IS NULL OR LOWER(l."city") = LOWER(${city}::text))
          AND (
            NOT ${hasAmenities}::boolean
            OR ARRAY(SELECT LOWER(a) FROM unnest(l."amenities") AS a) @> ${amenities}::text[]
          )
          AND (${q}::text IS NULL OR COALESCE(txt.matched, false) = true)
          AND (
            CASE
              WHEN l."vertical" = 'STAY' THEN
                (NOT ${requireStayRoomTypeMatch}::boolean OR COALESCE(stay_avail.matching_count, 0) > 0)
              WHEN l."vertical" = 'DINING' THEN
                (${rooms}::int IS NULL OR ${rooms}::int <= 1)
                AND (${guests}::int IS NULL OR COALESCE(dd."maxPartySize", 0) >= ${guests}::int)
                AND (${minPriceKobo}::bigint IS NULL OR 0::bigint >= ${minPriceKobo}::bigint)
                AND (${maxPriceKobo}::bigint IS NULL OR 0::bigint <= ${maxPriceKobo}::bigint)
                AND (
                  NOT ${hasDateWindow}::boolean
                  OR EXISTS (
                    SELECT 1
                    FROM "DiningSlot" ds
                    WHERE ds."listingId" = l."id"
                      AND ds."startsAt" >= ${windowStart}
                      AND ds."startsAt" <= ${windowEnd}
                      AND ds."closed" = false
                      AND ds."capacity" - ds."bookedCovers" >= ${effectiveGuests}::int
                  )
                )
              ELSE
                (${rooms}::int IS NULL OR ${rooms}::int <= 1)
                AND (NOT ${requireExperienceSessionMatch}::boolean OR COALESCE(exp_avail.matching_count, 0) > 0)
            END
          )
      )
      SELECT
        c."id",
        c.effective_price_kobo AS "effectivePriceKobo",
        c.sort_score::text AS "sortScore"
      FROM candidate_listings c
      WHERE ${cursorCondition}
      ORDER BY ${orderByClause}
      LIMIT ${limit + 1}
    `);

    const pagedCandidates = buildPage(candidateRows, limit, (row) =>
      encodeCandidateCursor(sort, row),
    );

    if (pagedCandidates.data.length === 0) {
      return { data: [], nextCursor: null };
    }

    const ids = pagedCandidates.data.map((row) => row.id);
    const hydratedRows = await this.prisma.listing.findMany({
      where: { id: { in: ids } },
      include: listingHydrationInclude,
    });
    const hydratedById = new Map(hydratedRows.map((row) => [row.id, row]));

    const items: SearchListingItemDto[] = [];
    for (const candidate of pagedCandidates.data) {
      const hydrated = hydratedById.get(candidate.id);
      if (hydrated !== undefined) {
        items.push(toSearchItemDto(hydrated, candidate.effectivePriceKobo, locale));
      }
    }

    return {
      data: items,
      nextCursor: pagedCandidates.nextCursor,
    };
  }

  /**
   * `POST /v1/search/ai` (ARCHITECTURE.md 10, PRD SE-4):
   * 1. Enforces per-IP and per-user rate limits.
   * 2. Checks the 10-minute normalized query cache.
   * 3. On cache miss, enforces the per-user daily cap, calls OpenAI with today's
   *    date in Africa/Lagos, validates output with Zod, verifies location against
   *    known locations, clamps numbers, and caches for 10 minutes.
   * 4. Runs `this.search` with the validated filters.
   */
  async aiSearch(
    input: AiSearchBodyInput,
    locale: Locale,
    caller: AiSearchCallerContext = {},
  ): Promise<AiSearchResultDto> {
    const nowMs = clock.now().getTime();
    const today = todayInLagos(clock.now());

    this.enforceWindowRateLimits(caller, nowMs);

    const cacheKey = normalizeAiSearchCacheKey(today, input.query);
    const cached = this.cache.get(cacheKey);

    let interpretedFilters: InterpretedSearchFilters;
    if (cached !== undefined && cached.expiresAtMs > nowMs) {
      interpretedFilters = cached.filters;
    } else {
      this.enforceDailyUserCap(caller, today);

      let rawModelOutput: unknown;
      try {
        rawModelOutput = await this.openai.parseSearchQuery({
          query: input.query,
          locale,
          today,
        });
      } catch {
        throw new AppError('AI_SEARCH_UNAVAILABLE', 503, {
          reason: 'provider_error',
        });
      }

      const parsed = aiModelOutputSchema.safeParse(rawModelOutput);
      if (!parsed.success) {
        throw new AppError('AI_SEARCH_UNAVAILABLE', 503, {
          reason: 'invalid_model_output',
        });
      }

      const resolvedLocation = await this.locations.resolveKnownLocation({
        state: parsed.data.state,
        city: parsed.data.city,
      });

      interpretedFilters = clampAndNormalizeAiFilters(parsed.data, resolvedLocation);

      this.cache.set(cacheKey, {
        filters: interpretedFilters,
        expiresAtMs: nowMs + this.cacheTtlMs,
      });
    }

    const searchQuery = this.toSearchListingsQuery(interpretedFilters);
    const page = await this.search(searchQuery, locale);

    return {
      interpretedFilters,
      results: page.data,
      nextCursor: page.nextCursor,
    };
  }

  private toSearchListingsQuery(
    filters: InterpretedSearchFilters,
  ): SearchListingsQuery {
    return {
      ...(filters.vertical === null ? {} : { vertical: filters.vertical }),
      ...(filters.state === null ? {} : { state: filters.state }),
      ...(filters.city === null ? {} : { city: filters.city }),
      ...(filters.q === null ? {} : { q: filters.q }),
      ...(filters.checkIn === null ? {} : { checkIn: filters.checkIn }),
      ...(filters.checkOut === null ? {} : { checkOut: filters.checkOut }),
      ...(filters.date === null ? {} : { date: filters.date }),
      ...(filters.guests === null ? {} : { guests: filters.guests }),
      ...(filters.rooms === null ? {} : { rooms: filters.rooms }),
      ...(filters.minPriceKobo === null ? {} : { minPriceKobo: filters.minPriceKobo }),
      ...(filters.maxPriceKobo === null ? {} : { maxPriceKobo: filters.maxPriceKobo }),
      ...(filters.amenities.length === 0 ? {} : { amenities: filters.amenities }),
      sort: filters.sort,
    };
  }

  private enforceWindowRateLimits(caller: AiSearchCallerContext, nowMs: number): void {
    const ipKey = caller.ip?.trim() || 'anonymous-ip';
    this.consumeWindowBucket(
      this.ipWindowBuckets,
      ipKey,
      this.rateLimitPerIpMax,
      nowMs,
      'ai_search_rate_limited',
    );

    if (caller.userId !== undefined && caller.userId.trim() !== '') {
      this.consumeWindowBucket(
        this.userWindowBuckets,
        caller.userId,
        this.rateLimitPerUserMax,
        nowMs,
        'ai_search_rate_limited',
      );
    }
  }

  private consumeWindowBucket(
    map: Map<string, WindowBucket>,
    key: string,
    maxRequests: number,
    nowMs: number,
    reason: string,
  ): void {
    const existing = map.get(key);
    if (existing === undefined || existing.resetAtMs <= nowMs) {
      map.set(key, { count: 1, resetAtMs: nowMs + this.rateLimitWindowMs });
      return;
    }

    if (existing.count >= maxRequests) {
      throw new AppError('RATE_LIMITED', 429, { reason });
    }

    existing.count += 1;
  }

  private enforceDailyUserCap(caller: AiSearchCallerContext, today: string): void {
    const key =
      caller.userId !== undefined && caller.userId.trim() !== ''
        ? `user:${caller.userId}`
        : `ip:${caller.ip?.trim() || 'anonymous-ip'}`;

    const existing = this.userDailyBuckets.get(key);
    if (existing === undefined || existing.day !== today) {
      this.userDailyBuckets.set(key, { day: today, count: 1 });
      return;
    }

    if (existing.count >= this.dailyUserCap) {
      throw new AppError('RATE_LIMITED', 429, {
        reason: 'ai_search_daily_cap_exceeded',
      });
    }

    existing.count += 1;
  }
}
