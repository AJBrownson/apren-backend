import type { Vertical } from '../../generated/prisma/client.js';
import type { ListingDetailsDto } from '../listings/listings.schemas.js';

export const SEARCH_SORT_OPTIONS = ['relevance', 'price_asc', 'price_desc', 'rating'] as const;

export type SearchSort = (typeof SEARCH_SORT_OPTIONS)[number];

export const AI_SEARCH_LIMITS = {
  MIN_GUESTS: 1,
  MAX_GUESTS: 50,
  MIN_ROOMS: 1,
  MAX_ROOMS: 20,
  MIN_PRICE_KOBO: 0,
  MAX_PRICE_KOBO: 5_000_000_000, // 50,000,000 NGN in kobo
  MAX_AMENITIES: 20,
  CACHE_TTL_MS: 10 * 60 * 1_000, // 10 minutes
  RATE_LIMIT_WINDOW_MS: 60_000, // 1 minute
  RATE_LIMIT_PER_USER_MAX: 10,
  RATE_LIMIT_PER_IP_MAX: 20,
  DAILY_USER_CAP: 50,
} as const;

export interface InterpretedSearchFilters {
  readonly vertical: Vertical | null;
  readonly state: string | null;
  readonly city: string | null;
  readonly q: string | null;
  readonly checkIn: string | null;
  readonly checkOut: string | null;
  readonly date: string | null;
  readonly guests: number | null;
  readonly rooms: number | null;
  readonly minPriceKobo: number | null;
  readonly maxPriceKobo: number | null;
  readonly amenities: string[];
  readonly sort: SearchSort;
}

export interface SearchListingItemDto {
  readonly id: string;
  readonly slug: string;
  readonly vertical: Vertical;
  readonly bookingMode: 'INSTANT' | 'REQUEST';
  readonly state: string;
  readonly city: string;
  readonly area: string | null;
  readonly amenities: string[];
  readonly acceptsPoints: boolean;
  readonly maxPointsPercent: number;
  readonly ratingAvg: number;
  readonly ratingCount: number;
  readonly coverImageUrl: string | null;
  readonly priceFromKobo: number | null;
  readonly translation: {
    readonly locale: 'en' | 'pcm';
    readonly name: string;
    readonly description: string;
    readonly isFallback: boolean;
  };
  readonly partner: {
    readonly id: string;
    readonly businessName: string;
  };
  readonly details: ListingDetailsDto | null;
}

export interface AiSearchResultDto {
  readonly interpretedFilters: InterpretedSearchFilters;
  readonly results: SearchListingItemDto[];
  readonly nextCursor: string | null;
}

export interface AiSearchCallerContext {
  readonly userId?: string | undefined;
  readonly ip?: string | undefined;
}

export interface SearchServiceOptions {
  readonly cacheTtlMs?: number;
  readonly rateLimitWindowMs?: number;
  readonly rateLimitPerUserMax?: number;
  readonly rateLimitPerIpMax?: number;
  readonly dailyUserCap?: number;
}
