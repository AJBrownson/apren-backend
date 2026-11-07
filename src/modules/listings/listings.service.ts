import { randomUUID } from 'node:crypto';
import type {
  Listing,
  ListingImage,
  ListingTranslation,
  Partner,
  Prisma,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import type { Locale } from '../../lib/i18n.js';
import { logger } from '../../lib/logger.js';
import { buildPage, decodeCursor, parseLimit } from '../../lib/pagination.js';
import { isUniqueViolation } from '../../lib/prisma-errors.js';
import { clock } from '../../lib/time.js';
import type { Providers } from '../../providers/index.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import type { AdminActor, PartnerActor } from '../auth/auth.types.js';
import type { JobQueue } from '../../jobs/queue.js';
import type { LocationsService } from '../locations/locations.service.js';
import type { SettingsService } from '../settings/settings.service.js';
import { generateListingSlug } from './listing-slug.js';
import {
  IMAGE_CONTENT_EXTENSIONS,
  type AdminListingDetailDto,
  type AdminListingSummaryDto,
  type CreateListingImageInput,
  type CreateListingInput,
  type ImageUploadUrlInput,
  type ListingDetailsDto,
  type ListingImageDto,
  type ListingPointsSettingsInput,
  type ListAdminListingsQuery,
  type ListPartnerListingsQuery,
  type PartnerListingDetailDto,
  type PartnerListingSummaryDto,
  type PublicListingDto,
  type TranslationDto,
  type UpdateListingImageInput,
  type UpdateListingInput,
} from './listings.schemas.js';

type ListingWithTranslations = Listing & { readonly translations: ListingTranslation[] };

type ListingWithRelations = ListingWithTranslations & {
  readonly images: ListingImage[];
  readonly stayDetails: {
    readonly propertyType: string;
    readonly checkInTime: string;
    readonly checkOutTime: string;
    readonly starRating: number | null;
  } | null;
  readonly diningDetails: {
    readonly cuisine: string[];
    readonly priceRange: number | null;
    readonly maxPartySize: number;
    readonly reservationPointsCost: number;
  } | null;
  readonly experienceDetails: {
    readonly category: string;
    readonly durationMins: number;
    readonly meetingPoint: string | null;
    readonly minAge: number | null;
  } | null;
};

type ListingWithPartner = ListingWithRelations & { readonly partner: Partner };

const listingRelations = {
  translations: true,
  images: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  stayDetails: true,
  diningDetails: true,
  experienceDetails: true,
} satisfies Prisma.ListingInclude;

const summaryRelations = {
  translations: true,
} satisfies Prisma.ListingInclude;

function decimalToNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  return Number(value);
}

function englishNameOf(row: { readonly translations: ListingTranslation[] }): string {
  const english = row.translations.find((translation) => translation.locale === 'en');
  return english?.name ?? 'Untitled listing';
}

function toTranslationDto(row: ListingTranslation | undefined): TranslationDto | null {
  if (row === undefined) {
    return null;
  }
  return {
    name: row.name,
    description: row.description,
    isMachineTranslated: row.isMachineTranslated,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
  };
}

function requiredTranslationDto(row: ListingTranslation): TranslationDto {
  const dto = toTranslationDto(row);
  if (dto === null) {
    throw new AppError('INTERNAL_ERROR');
  }
  return dto;
}

function toTranslationsDto(rows: readonly ListingTranslation[]): {
  en: TranslationDto | null;
  pcm: TranslationDto | null;
} {
  return {
    en: toTranslationDto(rows.find((row) => row.locale === 'en')),
    pcm: toTranslationDto(rows.find((row) => row.locale === 'pcm')),
  };
}

function toImageDto(row: ListingImage): ListingImageDto {
  return { id: row.id, url: row.url, altText: row.altText, sortOrder: row.sortOrder };
}

function toDetailsDto(row: ListingWithRelations): ListingDetailsDto | null {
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

function toPartnerSummary(row: ListingWithTranslations): PartnerListingSummaryDto {
  return {
    id: row.id,
    slug: row.slug,
    vertical: row.vertical,
    status: row.status,
    name: englishNameOf(row),
    state: row.state,
    city: row.city,
    coverImageUrl: row.coverImageUrl,
    rejectionReason: row.rejectionReason,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toPartnerDetail(row: ListingWithRelations): PartnerListingDetailDto {
  return {
    id: row.id,
    slug: row.slug,
    vertical: row.vertical,
    status: row.status,
    bookingMode: row.bookingMode,
    state: row.state,
    city: row.city,
    area: row.area,
    addressLine: row.addressLine,
    latitude: decimalToNumber(row.latitude),
    longitude: decimalToNumber(row.longitude),
    amenities: row.amenities,
    acceptsPoints: row.acceptsPoints,
    maxPointsPercent: row.maxPointsPercent,
    coverImageUrl: row.coverImageUrl,
    ratingAvg: decimalToNumber(row.ratingAvg) ?? 0,
    ratingCount: row.ratingCount,
    rejectionReason: row.rejectionReason,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    translations: toTranslationsDto(row.translations),
    images: row.images.map(toImageDto),
    details: toDetailsDto(row),
  };
}

function toAdminSummary(
  row: ListingWithTranslations & { readonly partner: Partner },
): AdminListingSummaryDto {
  return {
    id: row.id,
    slug: row.slug,
    vertical: row.vertical,
    status: row.status,
    name: englishNameOf(row),
    state: row.state,
    city: row.city,
    coverImageUrl: row.coverImageUrl,
    rejectionReason: row.rejectionReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    partner: {
      id: row.partner.id,
      businessName: row.partner.businessName,
      status: row.partner.status,
      hasSubaccount: row.partner.paystackSubaccountCode !== null,
    },
  };
}

function toAdminDetail(row: ListingWithPartner): AdminListingDetailDto {
  return {
    ...toAdminSummary(row),
    bookingMode: row.bookingMode,
    area: row.area,
    addressLine: row.addressLine,
    latitude: decimalToNumber(row.latitude),
    longitude: decimalToNumber(row.longitude),
    amenities: row.amenities,
    acceptsPoints: row.acceptsPoints,
    maxPointsPercent: row.maxPointsPercent,
    ratingAvg: decimalToNumber(row.ratingAvg) ?? 0,
    ratingCount: row.ratingCount,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    translations: toTranslationsDto(row.translations),
    images: row.images.map(toImageDto),
    details: toDetailsDto(row),
    partner: {
      id: row.partner.id,
      businessName: row.partner.businessName,
      contactEmail: row.partner.contactEmail,
      contactPhone: row.partner.contactPhone,
      status: row.partner.status,
      hasSubaccount: row.partner.paystackSubaccountCode !== null,
      paystackSubaccountCode: row.partner.paystackSubaccountCode,
    },
  };
}

function toPublicDetail(row: ListingWithPartner, locale: Locale): PublicListingDto {
  const requested = row.translations.find((translation) => translation.locale === locale);
  const english = row.translations.find((translation) => translation.locale === 'en');
  const chosen =
    requested !== undefined && requested.name.trim() !== '' && requested.description.trim() !== ''
      ? requested
      : english;

  if (chosen === undefined) {
    // Approval requires English text, so this is a data-integrity fallback.
    throw new AppError('NOT_FOUND', 404, { reason: 'listing_not_found' });
  }

  return {
    id: row.id,
    slug: row.slug,
    vertical: row.vertical,
    bookingMode: row.bookingMode,
    state: row.state,
    city: row.city,
    area: row.area,
    addressLine: row.addressLine,
    latitude: decimalToNumber(row.latitude),
    longitude: decimalToNumber(row.longitude),
    amenities: row.amenities,
    acceptsPoints: row.acceptsPoints,
    maxPointsPercent: row.maxPointsPercent,
    ratingAvg: decimalToNumber(row.ratingAvg) ?? 0,
    ratingCount: row.ratingCount,
    coverImageUrl: row.coverImageUrl,
    images: row.images.map(toImageDto),
    details: toDetailsDto(row),
    translation: {
      locale: chosen.locale,
      name: chosen.name,
      description: chosen.description,
      isFallback: chosen.locale !== locale,
    },
    partner: { id: row.partner.id, businessName: row.partner.businessName },
  };
}

function listingNotFound(): AppError {
  return new AppError('NOT_FOUND', 404, { reason: 'listing_not_found' });
}

function imageNotFound(): AppError {
  return new AppError('NOT_FOUND', 404, { reason: 'image_not_found' });
}

function suspended(): AppError {
  return new AppError('CONFLICT', 409, { reason: 'listing_suspended' });
}

function invalidStatus(): AppError {
  return new AppError('CONFLICT', 409, { reason: 'invalid_status' });
}

/**
 * Listings module: owns Listing, ListingTranslation, ListingImage and the three
 * vertical detail tables (ARCHITECTURE.md 4). Admin review routes call into this
 * service so only one module writes listing content.
 *
 * The public surface only ever sees APPROVED listings from VERIFIED partners.
 */
export class ListingsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly providers: Providers,
    private readonly audit: AuditService,
    private readonly locations: LocationsService,
    private readonly settings: SettingsService,
    private readonly jobs: JobQueue,
    private readonly storageBucket: string,
  ) {}

  async createListing(
    actor: PartnerActor,
    input: CreateListingInput,
    context: AuditContext = {},
  ): Promise<PartnerListingDetailDto> {
    await this.locations.assertKnownPair(input.state, input.city);
    const defaultMaxPoints = await this.settings.get('defaultMaxPointsPercent');

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const slug = generateListingSlug(input.name);

      try {
        const created = await this.prisma.$transaction(async (tx) => {
          const row = await tx.listing.create({
            data: {
              partnerId: actor.staff.partnerId,
              vertical: input.vertical,
              slug,
              state: input.state,
              city: input.city,
              area: input.area ?? null,
              addressLine: input.addressLine,
              latitude: input.latitude ?? null,
              longitude: input.longitude ?? null,
              amenities: input.amenities ?? [],
              bookingMode: input.bookingMode ?? 'REQUEST',
              maxPointsPercent: defaultMaxPoints,
              translations: {
                create: {
                  locale: 'en',
                  name: input.name,
                  description: input.description,
                },
              },
              ...(input.vertical === 'STAY'
                ? {
                    stayDetails: {
                      create: {
                        propertyType: input.stayDetails.propertyType,
                        checkInTime: input.stayDetails.checkInTime,
                        checkOutTime: input.stayDetails.checkOutTime,
                        starRating: input.stayDetails.starRating ?? null,
                      },
                    },
                  }
                : input.vertical === 'DINING'
                  ? {
                      diningDetails: {
                        create: {
                          cuisine: input.diningDetails.cuisine,
                          priceRange: input.diningDetails.priceRange ?? null,
                          maxPartySize: input.diningDetails.maxPartySize ?? 8,
                          reservationPointsCost:
                            input.diningDetails.reservationPointsCost ?? 0,
                        },
                      },
                    }
                  : {
                      experienceDetails: {
                        create: {
                          category: input.experienceDetails.category,
                          durationMins: input.experienceDetails.durationMins,
                          meetingPoint: input.experienceDetails.meetingPoint ?? null,
                          minAge: input.experienceDetails.minAge ?? null,
                        },
                      },
                    }),
            },
            include: listingRelations,
          });

          await this.audit.record(
            {
              actor,
              action: 'listing.created',
              entityType: 'Listing',
              entityId: row.id,
              diff: {
                vertical: row.vertical,
                status: row.status,
                slug: row.slug,
                name: input.name,
              } as Prisma.InputJsonValue,
              context,
            },
            tx,
          );

          return row;
        });

        return toPartnerDetail(created);
      } catch (error) {
        if (!isUniqueViolation(error) || attempt === 4) {
          throw error;
        }
      }
    }

    throw new AppError('INTERNAL_ERROR');
  }

  async listPartnerListings(
    actor: PartnerActor,
    query: ListPartnerListingsQuery,
  ): Promise<{ data: PartnerListingSummaryDto[]; nextCursor: string | null }> {
    const limit = parseLimit(query.limit);
    let cursor: { readonly k: string; readonly id: string } | null = null;
    if (query.cursor !== undefined && query.cursor !== '') {
      const decoded = decodeCursor(query.cursor);
      if (typeof decoded.k !== 'string' || Number.isNaN(new Date(decoded.k).getTime())) {
        throw new AppError('VALIDATION_ERROR', 400, { parameter: 'cursor' });
      }
      cursor = { k: decoded.k, id: decoded.id };
    }

    const cursorDate = cursor === null ? null : new Date(cursor.k);
    const rows = await this.prisma.listing.findMany({
      where: {
        partnerId: actor.staff.partnerId,
        deletedAt: null,
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.vertical === undefined ? {} : { vertical: query.vertical }),
        ...(cursor === null || cursorDate === null
          ? {}
          : {
              OR: [
                { updatedAt: { lt: cursorDate } },
                { updatedAt: cursorDate, id: { lt: cursor.id } },
              ],
            }),
      },
      include: summaryRelations,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const page = buildPage(rows, limit, (row) => ({
      k: row.updatedAt.toISOString(),
      id: row.id,
    }));

    return { data: page.data.map(toPartnerSummary), nextCursor: page.nextCursor };
  }

  async getPartnerListing(actor: PartnerActor, listingId: string): Promise<PartnerListingDetailDto> {
    return toPartnerDetail(await this.findPartnerListing(actor, listingId));
  }

  async updateListing(
    actor: PartnerActor,
    listingId: string,
    input: UpdateListingInput,
    context: AuditContext = {},
  ): Promise<PartnerListingDetailDto> {
    const current = await this.findPartnerListing(actor, listingId);
    if (current.status === 'SUSPENDED') {
      throw suspended();
    }

    if (
      (input.stayDetails !== undefined && current.vertical !== 'STAY') ||
      (input.diningDetails !== undefined && current.vertical !== 'DINING') ||
      (input.experienceDetails !== undefined && current.vertical !== 'EXPERIENCE')
    ) {
      throw new AppError('VALIDATION_ERROR', 400, { reason: 'vertical_details_mismatch' });
    }

    const nextState = input.state ?? current.state;
    const nextCity = input.city ?? current.city;
    if (input.state !== undefined || input.city !== undefined) {
      await this.locations.assertKnownPair(nextState, nextCity);
    }

    const nextLatitude =
      input.latitude === undefined ? decimalToNumber(current.latitude) : input.latitude;
    const nextLongitude =
      input.longitude === undefined ? decimalToNumber(current.longitude) : input.longitude;
    if ((nextLatitude === null) !== (nextLongitude === null)) {
      throw new AppError('VALIDATION_ERROR', 400, { reason: 'coordinates_incomplete' });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.listing.update({
        where: { id: listingId },
        data: {
          ...(input.state === undefined ? {} : { state: input.state }),
          ...(input.city === undefined ? {} : { city: input.city }),
          ...(input.area === undefined ? {} : { area: input.area }),
          ...(input.addressLine === undefined ? {} : { addressLine: input.addressLine }),
          ...(input.latitude === undefined ? {} : { latitude: input.latitude }),
          ...(input.longitude === undefined ? {} : { longitude: input.longitude }),
          ...(input.amenities === undefined ? {} : { amenities: input.amenities }),
          ...(input.bookingMode === undefined ? {} : { bookingMode: input.bookingMode }),
          ...(input.stayDetails === undefined
            ? {}
            : { stayDetails: { update: input.stayDetails } }),
          ...(input.diningDetails === undefined
            ? {}
            : { diningDetails: { update: input.diningDetails } }),
          ...(input.experienceDetails === undefined
            ? {}
            : { experienceDetails: { update: input.experienceDetails } }),
        },
        include: listingRelations,
      });

      await this.audit.record(
        {
          actor,
          action: 'listing.updated',
          entityType: 'Listing',
          entityId: row.id,
          diff: { changedFields: Object.keys(input) } as Prisma.InputJsonValue,
          context,
        },
        tx,
      );

      return row;
    });

    return toPartnerDetail(updated);
  }

  async deleteListing(
    actor: PartnerActor,
    listingId: string,
    context: AuditContext = {},
  ): Promise<void> {
    const current = await this.findPartnerListing(actor, listingId);
    const now = clock.now();

    if (current.status === 'PENDING_REVIEW' || current.status === 'SUSPENDED') {
      throw invalidStatus();
    }

    if (current.status === 'APPROVED') {
      await this.prisma.$transaction(async (tx) => {
        await tx.listing.update({
          where: { id: listingId },
          data: { status: 'ARCHIVED', rejectionReason: null },
        });
        await this.audit.record(
          {
            actor,
            action: 'listing.archived',
            entityType: 'Listing',
            entityId: listingId,
            diff: { from: 'APPROVED', to: 'ARCHIVED' },
            context,
          },
          tx,
        );
      });
      return;
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.listing.update({ where: { id: listingId }, data: { deletedAt: now } });
      await this.audit.record(
        {
          actor,
          action: 'listing.deleted',
          entityType: 'Listing',
          entityId: listingId,
          diff: { from: current.status, deleted: true },
          context,
        },
        tx,
      );
    });
  }

  async setPartnerTranslation(
    actor: PartnerActor,
    listingId: string,
    locale: Locale,
    input: { readonly name: string; readonly description: string },
    context: AuditContext = {},
  ): Promise<TranslationDto> {
    const current = await this.findPartnerListing(actor, listingId);
    if (current.status === 'SUSPENDED') {
      throw suspended();
    }

    const fromStatus = current.status;
    const becomesPending = fromStatus === 'APPROVED' && locale === 'en';

    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await tx.listingTranslation.upsert({
        where: { listingId_locale: { listingId, locale } },
        create: {
          listingId,
          locale,
          name: input.name,
          description: input.description,
          isMachineTranslated: false,
        },
        update: {
          name: input.name,
          description: input.description,
          isMachineTranslated: false,
          reviewedAt: null,
        },
      });

      if (becomesPending) {
        await tx.listing.update({
          where: { id: listingId },
          data: {
            status: 'PENDING_REVIEW',
            reviewedAt: null,
            reviewedByAdminId: null,
            rejectionReason: null,
          },
        });
      }

      await this.audit.record(
        {
          actor,
          action: 'listing.translation_updated',
          entityType: 'Listing',
          entityId: listingId,
          diff: {
            locale,
            fromStatus,
            toStatus: becomesPending ? 'PENDING_REVIEW' : fromStatus,
            reviewed: false,
          } as Prisma.InputJsonValue,
          context,
        },
        tx,
      );

      return row;
    });

    if (locale === 'en' && (fromStatus === 'PENDING_REVIEW' || becomesPending)) {
      await this.enqueueTranslation(listingId);
    }

    return requiredTranslationDto(saved);
  }

  async submitListing(
    actor: PartnerActor,
    listingId: string,
    context: AuditContext = {},
  ): Promise<PartnerListingDetailDto> {
    const current = await this.findPartnerListing(actor, listingId);
    if (current.status === 'SUSPENDED') {
      throw suspended();
    }
    if (current.status === 'APPROVED') {
      throw invalidStatus();
    }

    const english = current.translations.find((row) => row.locale === 'en');
    if (
      english === undefined ||
      english.name.trim() === '' ||
      english.description.trim() === ''
    ) {
      throw new AppError('CONFLICT', 409, { reason: 'english_required' });
    }

    if (current.status === 'PENDING_REVIEW') {
      await this.enqueueTranslation(listingId);
      return toPartnerDetail(current);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.listing.update({
        where: { id: listingId },
        data: {
          status: 'PENDING_REVIEW',
          rejectionReason: null,
          reviewedAt: null,
          reviewedByAdminId: null,
        },
        include: listingRelations,
      });
      await this.audit.record(
        {
          actor,
          action: 'listing.submitted',
          entityType: 'Listing',
          entityId: listingId,
          diff: { from: current.status, to: 'PENDING_REVIEW' },
          context,
        },
        tx,
      );
      return row;
    });

    await this.enqueueTranslation(listingId);
    return toPartnerDetail(updated);
  }

  async updatePointsSettings(
    actor: PartnerActor,
    listingId: string,
    input: ListingPointsSettingsInput,
    context: AuditContext = {},
  ): Promise<{ acceptsPoints: boolean; maxPointsPercent: number }> {
    const current = await this.findPartnerListing(actor, listingId);
    if (current.status === 'SUSPENDED') {
      throw suspended();
    }

    let maxPointsPercent = 0;
    if (input.acceptsPoints) {
      if (input.maxPointsPercent !== undefined) {
        maxPointsPercent = input.maxPointsPercent;
      } else if (current.acceptsPoints && current.maxPointsPercent > 0) {
        maxPointsPercent = current.maxPointsPercent;
      } else {
        maxPointsPercent = await this.settings.get('defaultMaxPointsPercent');
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.listing.update({
        where: { id: listingId },
        data: { acceptsPoints: input.acceptsPoints, maxPointsPercent },
      });
      await this.audit.record(
        {
          actor,
          action: 'listing.points_settings_updated',
          entityType: 'Listing',
          entityId: listingId,
          diff: {
            from: {
              acceptsPoints: current.acceptsPoints,
              maxPointsPercent: current.maxPointsPercent,
            },
            to: { acceptsPoints: row.acceptsPoints, maxPointsPercent: row.maxPointsPercent },
          } as Prisma.InputJsonValue,
          context,
        },
        tx,
      );
      return row;
    });

    return {
      acceptsPoints: updated.acceptsPoints,
      maxPointsPercent: updated.maxPointsPercent,
    };
  }

  async createImageUploadUrl(
    actor: PartnerActor,
    listingId: string,
    input: ImageUploadUrlInput,
  ): Promise<{ path: string; signedUrl: string; token: string; publicUrl: string }> {
    const current = await this.findPartnerListing(actor, listingId);
    if (current.status === 'SUSPENDED') {
      throw suspended();
    }

    const extension = IMAGE_CONTENT_EXTENSIONS[input.contentType];
    const path = `listings/${listingId}/${randomUUID()}.${extension}`;

    try {
      const upload = await this.providers.supabaseAdmin.createSignedUploadUrl(
        this.storageBucket,
        path,
      );
      return {
        path,
        signedUrl: upload.signedUrl,
        token: upload.token,
        publicUrl: this.providers.supabaseAdmin.publicUrl(this.storageBucket, path),
      };
    } catch (error) {
      logger.error({ listingId, err: error }, 'failed to create a signed image upload URL');
      throw new AppError('SERVICE_UNAVAILABLE', 503, { reason: 'storage_unavailable' });
    }
  }

  async addImage(
    actor: PartnerActor,
    listingId: string,
    input: CreateListingImageInput,
    context: AuditContext = {},
  ): Promise<ListingImageDto> {
    const current = await this.findPartnerListing(actor, listingId);
    if (current.status === 'SUSPENDED') {
      throw suspended();
    }

    const prefix = `listings/${listingId}/`;
    if (!input.path.startsWith(prefix)) {
      throw new AppError('VALIDATION_ERROR', 400, { reason: 'image_path_invalid' });
    }

    const url = this.providers.supabaseAdmin.publicUrl(this.storageBucket, input.path);

    const image = await this.prisma.$transaction(async (tx) => {
      const highest = await tx.listingImage.aggregate({
        where: { listingId },
        _max: { sortOrder: true },
      });
      const sortOrder = input.sortOrder ?? (highest._max.sortOrder ?? -1) + 1;

      const row = await tx.listingImage.create({
        data: {
          listingId,
          url,
          altText: input.altText ?? null,
          sortOrder,
        },
      });

      await this.recomputeCover(tx, listingId);
      await this.audit.record(
        {
          actor,
          action: 'listing.image_added',
          entityType: 'ListingImage',
          entityId: row.id,
          diff: { listingId, sortOrder: row.sortOrder, path: input.path },
          context,
        },
        tx,
      );

      return row;
    });

    return toImageDto(image);
  }

  async updateImage(
    actor: PartnerActor,
    listingId: string,
    imageId: string,
    input: UpdateListingImageInput,
    context: AuditContext = {},
  ): Promise<ListingImageDto> {
    const current = await this.findPartnerListing(actor, listingId);
    if (current.status === 'SUSPENDED') {
      throw suspended();
    }

    const existing = await this.prisma.listingImage.findFirst({
      where: { id: imageId, listingId },
    });
    if (existing === null) {
      throw imageNotFound();
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.listingImage.update({
        where: { id: imageId },
        data: {
          ...(input.altText === undefined ? {} : { altText: input.altText }),
          ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
        },
      });
      await this.recomputeCover(tx, listingId);
      await this.audit.record(
        {
          actor,
          action: 'listing.image_updated',
          entityType: 'ListingImage',
          entityId: imageId,
          diff: { listingId, changedFields: Object.keys(input) },
          context,
        },
        tx,
      );
      return row;
    });

    return toImageDto(updated);
  }

  async deleteImage(
    actor: PartnerActor,
    listingId: string,
    imageId: string,
    context: AuditContext = {},
  ): Promise<void> {
    const current = await this.findPartnerListing(actor, listingId);
    if (current.status === 'SUSPENDED') {
      throw suspended();
    }

    const existing = await this.prisma.listingImage.findFirst({
      where: { id: imageId, listingId },
    });
    if (existing === null) {
      throw imageNotFound();
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.listingImage.delete({ where: { id: imageId } });
      await this.recomputeCover(tx, listingId);
      await this.audit.record(
        {
          actor,
          action: 'listing.image_removed',
          entityType: 'ListingImage',
          entityId: imageId,
          diff: { listingId, url: existing.url },
          context,
        },
        tx,
      );
    });
  }

  async getPublicListing(slug: string, locale: Locale): Promise<PublicListingDto> {
    const row = await this.prisma.listing.findFirst({
      where: {
        slug,
        status: 'APPROVED',
        deletedAt: null,
        partner: { status: 'VERIFIED' },
      },
      include: { ...listingRelations, partner: true },
    });

    if (row === null) {
      throw listingNotFound();
    }

    return toPublicDetail(row, locale);
  }

  async listAdminListings(
    query: ListAdminListingsQuery,
  ): Promise<{ data: AdminListingSummaryDto[]; nextCursor: string | null }> {
    const limit = parseLimit(query.limit);
    let cursor: { readonly k: string; readonly id: string } | null = null;
    if (query.cursor !== undefined && query.cursor !== '') {
      const decoded = decodeCursor(query.cursor);
      if (typeof decoded.k !== 'string' || Number.isNaN(new Date(decoded.k).getTime())) {
        throw new AppError('VALIDATION_ERROR', 400, { parameter: 'cursor' });
      }
      cursor = { k: decoded.k, id: decoded.id };
    }

    const cursorDate = cursor === null ? null : new Date(cursor.k);
    const rows = await this.prisma.listing.findMany({
      where: {
        deletedAt: null,
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.vertical === undefined ? {} : { vertical: query.vertical }),
        ...(query.partnerId === undefined ? {} : { partnerId: query.partnerId }),
        ...(cursor === null || cursorDate === null
          ? {}
          : {
              OR: [
                { createdAt: { lt: cursorDate } },
                { createdAt: cursorDate, id: { lt: cursor.id } },
              ],
            }),
      },
      include: { ...summaryRelations, partner: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const page = buildPage(rows, limit, (row) => ({
      k: row.createdAt.toISOString(),
      id: row.id,
    }));

    return { data: page.data.map(toAdminSummary), nextCursor: page.nextCursor };
  }

  async getAdminListing(listingId: string): Promise<AdminListingDetailDto> {
    return toAdminDetail(await this.findAdminListing(listingId));
  }

  async setAdminTranslation(
    actor: AdminActor,
    listingId: string,
    locale: Locale,
    input: { readonly name: string; readonly description: string },
    context: AuditContext = {},
  ): Promise<TranslationDto> {
    await this.findAdminListing(listingId);
    const now = clock.now();

    const saved = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.listingTranslation.findUnique({
        where: { listingId_locale: { listingId, locale } },
      });
      const textChanged =
        existing === null ||
        existing.name !== input.name ||
        existing.description !== input.description;

      const row = await tx.listingTranslation.upsert({
        where: { listingId_locale: { listingId, locale } },
        create: {
          listingId,
          locale,
          name: input.name,
          description: input.description,
          isMachineTranslated: false,
          reviewedAt: now,
        },
        update: {
          name: input.name,
          description: input.description,
          isMachineTranslated: textChanged
            ? false
            : (existing?.isMachineTranslated ?? false),
          reviewedAt: now,
        },
      });

      await this.audit.record(
        {
          actor,
          action: 'listing.translation_updated',
          entityType: 'Listing',
          entityId: listingId,
          diff: { locale, reviewed: true, textChanged } as Prisma.InputJsonValue,
          context,
        },
        tx,
      );

      return row;
    });

    return requiredTranslationDto(saved);
  }

  async approveListing(
    actor: AdminActor,
    listingId: string,
    context: AuditContext = {},
  ): Promise<AdminListingDetailDto> {
    const current = await this.findAdminListing(listingId);
    if (current.status !== 'PENDING_REVIEW' && current.status !== 'SUSPENDED') {
      throw invalidStatus();
    }

    const english = current.translations.find((row) => row.locale === 'en');
    if (
      english === undefined ||
      english.name.trim() === '' ||
      english.description.trim() === ''
    ) {
      throw new AppError('CONFLICT', 409, { reason: 'english_required' });
    }
    if (current.partner.status !== 'VERIFIED') {
      throw new AppError('PARTNER_NOT_VERIFIED', 409);
    }
    const takesCash = current.vertical === 'STAY' || current.vertical === 'EXPERIENCE';
    if (takesCash && current.partner.paystackSubaccountCode === null) {
      throw new AppError('SUBACCOUNT_MISSING', 409);
    }

    const from = current.status;
    const now = clock.now();

    await this.prisma.$transaction(async (tx) => {
      await tx.listing.update({
        where: { id: listingId },
        data: {
          status: 'APPROVED',
          reviewedAt: now,
          reviewedByAdminId: actor.admin.id,
          rejectionReason: null,
        },
      });
      await tx.listingTranslation.update({
        where: { listingId_locale: { listingId, locale: 'en' } },
        data: { reviewedAt: now },
      });
      await this.audit.record(
        {
          actor,
          action: 'listing.approved',
          entityType: 'Listing',
          entityId: listingId,
          diff: { from, to: 'APPROVED' },
          context,
        },
        tx,
      );
    });

    return this.getAdminListing(listingId);
  }

  async rejectListing(
    actor: AdminActor,
    listingId: string,
    reason: string,
    context: AuditContext = {},
  ): Promise<AdminListingDetailDto> {
    const current = await this.findAdminListing(listingId);
    if (current.status !== 'PENDING_REVIEW') {
      throw invalidStatus();
    }

    const now = clock.now();
    await this.prisma.$transaction(async (tx) => {
      await tx.listing.update({
        where: { id: listingId },
        data: {
          status: 'REJECTED',
          rejectionReason: reason,
          reviewedAt: now,
          reviewedByAdminId: actor.admin.id,
        },
      });
      await this.audit.record(
        {
          actor,
          action: 'listing.rejected',
          entityType: 'Listing',
          entityId: listingId,
          diff: { from: current.status, to: 'REJECTED', reason },
          context,
        },
        tx,
      );
    });

    return this.getAdminListing(listingId);
  }

  async suspendListing(
    actor: AdminActor,
    listingId: string,
    reason: string,
    context: AuditContext = {},
  ): Promise<AdminListingDetailDto> {
    const current = await this.findAdminListing(listingId);
    if (current.status !== 'APPROVED') {
      throw invalidStatus();
    }

    const now = clock.now();
    await this.prisma.$transaction(async (tx) => {
      await tx.listing.update({
        where: { id: listingId },
        data: {
          status: 'SUSPENDED',
          rejectionReason: reason,
          reviewedAt: now,
          reviewedByAdminId: actor.admin.id,
        },
      });
      await this.audit.record(
        {
          actor,
          action: 'listing.suspended',
          entityType: 'Listing',
          entityId: listingId,
          diff: { from: current.status, to: 'SUSPENDED', reason },
          context,
        },
        tx,
      );
    });

    return this.getAdminListing(listingId);
  }

  private async findPartnerListing(
    actor: PartnerActor,
    listingId: string,
  ): Promise<ListingWithRelations> {
    const row = await this.prisma.listing.findFirst({
      where: { id: listingId, partnerId: actor.staff.partnerId, deletedAt: null },
      include: listingRelations,
    });
    if (row === null) {
      throw listingNotFound();
    }
    return row;
  }

  private async findAdminListing(listingId: string): Promise<ListingWithPartner> {
    const row = await this.prisma.listing.findFirst({
      where: { id: listingId, deletedAt: null },
      include: { ...listingRelations, partner: true },
    });
    if (row === null) {
      throw listingNotFound();
    }
    return row;
  }

  private async recomputeCover(
    tx: Prisma.TransactionClient,
    listingId: string,
  ): Promise<void> {
    const first = await tx.listingImage.findFirst({
      where: { listingId },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    await tx.listing.update({
      where: { id: listingId },
      data: { coverImageUrl: first?.url ?? null },
    });
  }

  private async enqueueTranslation(listingId: string): Promise<void> {
    try {
      await this.jobs.enqueue('translate-listing', { listingId });
    } catch (error) {
      // The listing is already submitted; an admin can still write the Pidgin text.
      logger.error({ listingId, err: error }, 'failed to enqueue translate-listing');
    }
  }
}
