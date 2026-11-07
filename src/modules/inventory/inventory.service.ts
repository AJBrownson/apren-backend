import type {
  DiningSlot,
  ExperienceSession,
  Listing,
  Prisma,
  PrismaClient,
  RoomInventory,
  RoomType,
  RoomTypeTranslation,
  Vertical,
} from '../../generated/prisma/client.js';
import type { JobQueue } from '../../jobs/queue.js';
import { AppError } from '../../lib/errors.js';
import type { Locale } from '../../lib/i18n.js';
import { logger } from '../../lib/logger.js';
import { fromApiKobo, toApiKobo } from '../../lib/money.js';
import { isUniqueViolation } from '../../lib/prisma-errors.js';
import {
  diffStayDays,
  lagosDayBounds,
  parseStayDate,
  stayDatesInclusive,
  toStayDateString,
} from '../../lib/time.js';
import type { AuditContext, AuditService } from '../admin/audit.service.js';
import type { PartnerActor } from '../auth/auth.types.js';
import {
  MAX_RANGE_DAYS,
  type BulkRoomInventoryInput,
  type BulkRoomInventoryResultDto,
  type CalendarBookingDto,
  type CreateDiningSlotInput,
  type CreateExperienceSessionInput,
  type CreateRoomTypeInput,
  type DiningSlotDto,
  type ExperienceSessionDto,
  type ListPartnerWindowQuery,
  type ListRoomTypesQuery,
  type PartnerCalendarDto,
  type PartnerCalendarQuery,
  type PublicAvailabilityDto,
  type PublicAvailabilityQuery,
  type RoomInventoryDayDto,
  type RoomTypeDto,
  type RoomTypeTranslationDto,
  type UpdateDiningSlotInput,
  type UpdateExperienceSessionInput,
  type UpdateRoomTypeInput,
} from './inventory.schemas.js';
import type {
  ReleaseDiningInput,
  ReleaseExperienceInput,
  ReleaseStayInput,
  ReservedDiningSlot,
  ReservedExperienceSession,
  ReservedStayNight,
  ReserveDiningInput,
  ReserveExperienceInput,
  ReserveStayInput,
} from './inventory.types.js';

type RoomTypeWithTranslations = RoomType & {
  readonly translations: RoomTypeTranslation[];
};

type PartnerListingContext = Listing & {
  readonly experienceDetails: { readonly durationMins: number } | null;
};

interface RawRoomInventoryRow {
  readonly id: string;
  readonly date: Date;
  readonly priceKobo: bigint;
}

interface RawDiningSlotRow {
  readonly id: string;
  readonly listingId: string;
  readonly startsAt: Date;
  readonly durationMins: number;
  readonly capacity: number;
  readonly bookedCovers: number;
}

interface RawExperienceSessionRow {
  readonly id: string;
  readonly listingId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly capacity: number;
  readonly bookedSeats: number;
  readonly priceKobo: bigint;
}

interface RawIdRow {
  readonly id: string;
}

const ACTIVE_CALENDAR_BOOKING_STATUSES = [
  'PENDING_PAYMENT',
  'AWAITING_PARTNER',
  'CONFIRMED',
  'COMPLETED',
] as const;

function listingNotFound(): AppError {
  return new AppError('NOT_FOUND', 404, { reason: 'listing_not_found' });
}

function roomTypeNotFound(): AppError {
  return new AppError('NOT_FOUND', 404, { reason: 'room_type_not_found' });
}

function diningSlotNotFound(): AppError {
  return new AppError('NOT_FOUND', 404, { reason: 'dining_slot_not_found' });
}

function sessionNotFound(): AppError {
  return new AppError('NOT_FOUND', 404, { reason: 'session_not_found' });
}

function listingSuspended(): AppError {
  return new AppError('CONFLICT', 409, { reason: 'listing_suspended' });
}

function toRoomTypeTranslationDto(
  row: RoomTypeTranslation | undefined,
): RoomTypeTranslationDto | null {
  if (row === undefined) {
    return null;
  }
  return {
    name: row.name,
    description: row.description,
  };
}

function englishRoomTypeTranslation(
  rows: readonly RoomTypeTranslation[],
): RoomTypeTranslation | undefined {
  return rows.find((row) => row.locale === 'en');
}

function toRoomTypeDto(row: RoomTypeWithTranslations): RoomTypeDto {
  const english = englishRoomTypeTranslation(row.translations);
  const pidgin = row.translations.find((translation) => translation.locale === 'pcm');
  return {
    id: row.id,
    listingId: row.listingId,
    name: english?.name ?? 'Untitled room type',
    description: english?.description ?? null,
    maxGuests: row.maxGuests,
    totalUnits: row.totalUnits,
    basePriceKobo: toApiKobo(row.basePriceKobo),
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    translations: {
      en: toRoomTypeTranslationDto(english),
      pcm: toRoomTypeTranslationDto(pidgin),
    },
  };
}

function toRoomInventoryDayDto(row: RoomInventory): RoomInventoryDayDto {
  const remaining = Math.max(0, row.totalUnits - row.bookedUnits);
  const availableUnits = row.closed ? 0 : remaining;
  return {
    date: toStayDateString(row.date),
    totalUnits: row.totalUnits,
    bookedUnits: row.bookedUnits,
    availableUnits,
    priceKobo: toApiKobo(row.priceKobo),
    closed: row.closed,
    available: !row.closed && remaining > 0,
  };
}

function toDiningSlotDto(row: DiningSlot): DiningSlotDto {
  const remaining = Math.max(0, row.capacity - row.bookedCovers);
  const availableCovers = row.closed ? 0 : remaining;
  return {
    id: row.id,
    listingId: row.listingId,
    startsAt: row.startsAt.toISOString(),
    durationMins: row.durationMins,
    capacity: row.capacity,
    bookedCovers: row.bookedCovers,
    availableCovers,
    closed: row.closed,
    available: !row.closed && remaining > 0,
  };
}

function toExperienceSessionDto(row: ExperienceSession): ExperienceSessionDto {
  const remaining = Math.max(0, row.capacity - row.bookedSeats);
  const availableSeats = row.closed ? 0 : remaining;
  return {
    id: row.id,
    listingId: row.listingId,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    capacity: row.capacity,
    bookedSeats: row.bookedSeats,
    availableSeats,
    priceKobo: toApiKobo(row.priceKobo),
    closed: row.closed,
    available: !row.closed && remaining > 0,
  };
}

function buildStartsAtFilter(query: ListPartnerWindowQuery): Prisma.DateTimeFilter | undefined {
  if (query.from === undefined && query.to === undefined) {
    return undefined;
  }
  return {
    ...(query.from === undefined ? {} : { gte: lagosDayBounds(query.from).start }),
    ...(query.to === undefined ? {} : { lte: lagosDayBounds(query.to).end }),
  };
}

function validateStayRange(from: string, to: string): void {
  const days = diffStayDays(from, to);
  if (days < 0 || days >= MAX_RANGE_DAYS) {
    throw new AppError('VALIDATION_ERROR', 400, { reason: 'invalid_date_range' });
  }
}

function assertPositiveInteger(value: number, reason: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new AppError('VALIDATION_ERROR', 400, { reason });
  }
}

/**
 * Inventory module: owns `RoomType`, `RoomTypeTranslation`, `RoomInventory`,
 * `DiningSlot` and `ExperienceSession` (ARCHITECTURE.md 4).
 *
 * Exports the atomic `reserve*` and `release*` methods used by the booking engine
 * (ARCHITECTURE.md 5.2).
 */
export class InventoryService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
    private readonly jobs: JobQueue,
  ) {}

  async listRoomTypes(
    actor: PartnerActor,
    listingId: string,
    query: ListRoomTypesQuery = {},
  ): Promise<RoomTypeDto[]> {
    await this.findPartnerListingForVertical(actor, listingId, 'STAY', false);
    const includeInactive = query.includeInactive === 'true';
    const rows = await this.prisma.roomType.findMany({
      where: {
        listingId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      include: { translations: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    return rows.map(toRoomTypeDto);
  }

  async createRoomType(
    actor: PartnerActor,
    listingId: string,
    input: CreateRoomTypeInput,
    context: AuditContext = {},
  ): Promise<RoomTypeDto> {
    await this.findPartnerListingForVertical(actor, listingId, 'STAY', true);
    const basePriceKobo = fromApiKobo(input.basePriceKobo);
    const translationsCreate: Prisma.RoomTypeTranslationCreateWithoutRoomTypeInput[] = [
      {
        locale: 'en',
        name: input.name,
        description: input.description ?? null,
      },
      ...(input.translations?.pcm === undefined
        ? []
        : [
            {
              locale: 'pcm' as const,
              name: input.translations.pcm.name,
              description: input.translations.pcm.description ?? null,
            },
          ]),
    ];

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.roomType.create({
        data: {
          listingId,
          maxGuests: input.maxGuests,
          totalUnits: input.totalUnits,
          basePriceKobo,
          translations: { create: translationsCreate },
        },
        include: { translations: true },
      });

      await this.audit.record(
        {
          actor,
          action: 'inventory.room_type_created',
          entityType: 'RoomType',
          entityId: row.id,
          diff: {
            listingId,
            name: input.name,
            maxGuests: row.maxGuests,
            totalUnits: row.totalUnits,
            basePriceKobo: toApiKobo(row.basePriceKobo),
          } as Prisma.InputJsonValue,
          context,
        },
        tx,
      );

      return row;
    });

    await this.enqueueExtendInventory(created.id);
    return toRoomTypeDto(created);
  }

  async updateRoomType(
    actor: PartnerActor,
    listingId: string,
    roomTypeId: string,
    input: UpdateRoomTypeInput,
    context: AuditContext = {},
  ): Promise<RoomTypeDto> {
    await this.findPartnerListingForVertical(actor, listingId, 'STAY', true);
    await this.findActiveRoomType(listingId, roomTypeId);

    const enPatch = input.translations?.en;
    const nextEnName = enPatch?.name ?? input.name;
    const nextEnDescription =
      enPatch !== undefined ? enPatch.description : input.description;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (nextEnName !== undefined || nextEnDescription !== undefined) {
        await tx.roomTypeTranslation.update({
          where: { roomTypeId_locale: { roomTypeId, locale: 'en' } },
          data: {
            ...(nextEnName === undefined ? {} : { name: nextEnName }),
            ...(nextEnDescription === undefined ? {} : { description: nextEnDescription }),
          },
        });
      }

      if (input.translations?.pcm !== undefined) {
        const pcmInput = input.translations.pcm;
        await tx.roomTypeTranslation.upsert({
          where: { roomTypeId_locale: { roomTypeId, locale: 'pcm' } },
          create: {
            roomTypeId,
            locale: 'pcm',
            name: pcmInput.name,
            description: pcmInput.description ?? null,
          },
          update: {
            name: pcmInput.name,
            ...(pcmInput.description === undefined
              ? {}
              : { description: pcmInput.description }),
          },
        });
      }

      const row = await tx.roomType.update({
        where: { id: roomTypeId },
        data: {
          ...(input.maxGuests === undefined ? {} : { maxGuests: input.maxGuests }),
          ...(input.totalUnits === undefined ? {} : { totalUnits: input.totalUnits }),
          ...(input.basePriceKobo === undefined
            ? {}
            : { basePriceKobo: fromApiKobo(input.basePriceKobo) }),
        },
        include: { translations: true },
      });

      await this.audit.record(
        {
          actor,
          action: 'inventory.room_type_updated',
          entityType: 'RoomType',
          entityId: roomTypeId,
          diff: {
            listingId,
            changedFields: Object.keys(input),
          } as Prisma.InputJsonValue,
          context,
        },
        tx,
      );

      return row;
    });

    return toRoomTypeDto(updated);
  }

  async deleteRoomType(
    actor: PartnerActor,
    listingId: string,
    roomTypeId: string,
    context: AuditContext = {},
  ): Promise<void> {
    await this.findPartnerListingForVertical(actor, listingId, 'STAY', true);
    await this.findActiveRoomType(listingId, roomTypeId);

    await this.prisma.$transaction(async (tx) => {
      await tx.roomType.update({
        where: { id: roomTypeId },
        data: { isActive: false },
      });

      await this.audit.record(
        {
          actor,
          action: 'inventory.room_type_deleted',
          entityType: 'RoomType',
          entityId: roomTypeId,
          diff: { listingId, isActive: false },
          context,
        },
        tx,
      );
    });
  }

  async bulkUpdateRoomInventory(
    actor: PartnerActor,
    roomTypeId: string,
    input: BulkRoomInventoryInput,
    context: AuditContext = {},
  ): Promise<BulkRoomInventoryResultDto> {
    const roomType = await this.prisma.roomType.findFirst({
      where: {
        id: roomTypeId,
        isActive: true,
        listing: {
          partnerId: actor.staff.partnerId,
          deletedAt: null,
        },
      },
      include: { listing: true },
    });

    if (roomType === null) {
      throw roomTypeNotFound();
    }
    if (roomType.listing.status === 'SUSPENDED') {
      throw listingSuspended();
    }

    const dates = stayDatesInclusive(input.from, input.to);
    const startDate = parseStayDate(input.from);
    const endDate = parseStayDate(input.to);
    const priceOverrideKobo =
      input.priceKobo === undefined ? undefined : fromApiKobo(input.priceKobo);

    const savedRows = await this.prisma.$transaction(async (tx) => {
      if (input.totalUnits !== undefined) {
        const conflict = await tx.roomInventory.findFirst({
          where: {
            roomTypeId,
            date: { gte: startDate, lte: endDate },
            bookedUnits: { gt: input.totalUnits },
          },
          select: { date: true, bookedUnits: true },
        });
        if (conflict !== null) {
          throw new AppError('CONFLICT', 409, {
            reason: 'total_units_below_booked',
            date: toStayDateString(conflict.date),
            bookedUnits: conflict.bookedUnits,
          });
        }
      }

      const results: RoomInventory[] = [];
      for (const date of dates) {
        const row = await tx.roomInventory.upsert({
          where: { roomTypeId_date: { roomTypeId, date } },
          create: {
            roomTypeId,
            date,
            totalUnits: input.totalUnits ?? roomType.totalUnits,
            bookedUnits: 0,
            priceKobo: priceOverrideKobo ?? roomType.basePriceKobo,
            closed: input.closed ?? false,
          },
          update: {
            ...(input.totalUnits === undefined ? {} : { totalUnits: input.totalUnits }),
            ...(priceOverrideKobo === undefined ? {} : { priceKobo: priceOverrideKobo }),
            ...(input.closed === undefined ? {} : { closed: input.closed }),
          },
        });
        results.push(row);
      }

      await this.audit.record(
        {
          actor,
          action: 'inventory.room_inventory_updated',
          entityType: 'RoomType',
          entityId: roomTypeId,
          diff: {
            listingId: roomType.listingId,
            from: input.from,
            to: input.to,
            daysUpdated: results.length,
            ...(input.totalUnits === undefined ? {} : { totalUnits: input.totalUnits }),
            ...(input.priceKobo === undefined ? {} : { priceKobo: input.priceKobo }),
            ...(input.closed === undefined ? {} : { closed: input.closed }),
          } as Prisma.InputJsonValue,
          context,
        },
        tx,
      );

      return results;
    });

    return {
      roomTypeId,
      from: input.from,
      to: input.to,
      daysUpdated: savedRows.length,
      days: savedRows.map(toRoomInventoryDayDto),
    };
  }

  async listDiningSlots(
    actor: PartnerActor,
    listingId: string,
    query: ListPartnerWindowQuery = {},
  ): Promise<DiningSlotDto[]> {
    await this.findPartnerListingForVertical(actor, listingId, 'DINING', false);
    const startsAtFilter = buildStartsAtFilter(query);
    const rows = await this.prisma.diningSlot.findMany({
      where: {
        listingId,
        ...(startsAtFilter === undefined ? {} : { startsAt: startsAtFilter }),
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });

    return rows.map(toDiningSlotDto);
  }

  async createDiningSlot(
    actor: PartnerActor,
    listingId: string,
    input: CreateDiningSlotInput,
    context: AuditContext = {},
  ): Promise<DiningSlotDto> {
    await this.findPartnerListingForVertical(actor, listingId, 'DINING', true);
    const startsAt = new Date(input.startsAt);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.diningSlot.create({
          data: {
            listingId,
            startsAt,
            durationMins: input.durationMins ?? 90,
            capacity: input.capacity,
            closed: input.closed ?? false,
          },
        });

        await this.audit.record(
          {
            actor,
            action: 'inventory.dining_slot_created',
            entityType: 'DiningSlot',
            entityId: row.id,
            diff: {
              listingId,
              startsAt: row.startsAt.toISOString(),
              durationMins: row.durationMins,
              capacity: row.capacity,
              closed: row.closed,
            },
            context,
          },
          tx,
        );

        return row;
      });

      return toDiningSlotDto(created);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('CONFLICT', 409, { reason: 'duplicate_slot' });
      }
      throw error;
    }
  }

  async updateDiningSlot(
    actor: PartnerActor,
    listingId: string,
    slotId: string,
    input: UpdateDiningSlotInput,
    context: AuditContext = {},
  ): Promise<DiningSlotDto> {
    await this.findPartnerListingForVertical(actor, listingId, 'DINING', true);
    const current = await this.findDiningSlot(listingId, slotId);

    if (input.capacity !== undefined && input.capacity < current.bookedCovers) {
      throw new AppError('CONFLICT', 409, {
        reason: 'capacity_below_booked',
        bookedCovers: current.bookedCovers,
      });
    }

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const row = await tx.diningSlot.update({
          where: { id: slotId },
          data: {
            ...(input.startsAt === undefined ? {} : { startsAt: new Date(input.startsAt) }),
            ...(input.durationMins === undefined ? {} : { durationMins: input.durationMins }),
            ...(input.capacity === undefined ? {} : { capacity: input.capacity }),
            ...(input.closed === undefined ? {} : { closed: input.closed }),
          },
        });

        await this.audit.record(
          {
            actor,
            action: 'inventory.dining_slot_updated',
            entityType: 'DiningSlot',
            entityId: slotId,
            diff: {
              listingId,
              changedFields: Object.keys(input),
            } as Prisma.InputJsonValue,
            context,
          },
          tx,
        );

        return row;
      });

      return toDiningSlotDto(updated);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('CONFLICT', 409, { reason: 'duplicate_slot' });
      }
      throw error;
    }
  }

  async deleteDiningSlot(
    actor: PartnerActor,
    listingId: string,
    slotId: string,
    context: AuditContext = {},
  ): Promise<void> {
    await this.findPartnerListingForVertical(actor, listingId, 'DINING', true);
    const current = await this.findDiningSlot(listingId, slotId);

    const referenced = await this.prisma.bookingItem.count({
      where: { diningSlotId: slotId },
    });
    if (current.bookedCovers > 0 || referenced > 0) {
      throw new AppError('CONFLICT', 409, { reason: 'slot_has_bookings' });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.diningSlot.delete({ where: { id: slotId } });

      await this.audit.record(
        {
          actor,
          action: 'inventory.dining_slot_deleted',
          entityType: 'DiningSlot',
          entityId: slotId,
          diff: { listingId, startsAt: current.startsAt.toISOString() },
          context,
        },
        tx,
      );
    });
  }

  async listExperienceSessions(
    actor: PartnerActor,
    listingId: string,
    query: ListPartnerWindowQuery = {},
  ): Promise<ExperienceSessionDto[]> {
    await this.findPartnerListingForVertical(actor, listingId, 'EXPERIENCE', false);
    const startsAtFilter = buildStartsAtFilter(query);
    const rows = await this.prisma.experienceSession.findMany({
      where: {
        listingId,
        ...(startsAtFilter === undefined ? {} : { startsAt: startsAtFilter }),
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });

    return rows.map(toExperienceSessionDto);
  }

  async createExperienceSession(
    actor: PartnerActor,
    listingId: string,
    input: CreateExperienceSessionInput,
    context: AuditContext = {},
  ): Promise<ExperienceSessionDto> {
    const listing = await this.findPartnerListingForVertical(
      actor,
      listingId,
      'EXPERIENCE',
      true,
    );
    const startsAt = new Date(input.startsAt);
    const durationMins = listing.experienceDetails?.durationMins ?? 120;
    const endsAt =
      input.endsAt === undefined
        ? new Date(startsAt.getTime() + durationMins * 60_000)
        : new Date(input.endsAt);
    const priceKobo = fromApiKobo(input.priceKobo);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.experienceSession.create({
          data: {
            listingId,
            startsAt,
            endsAt,
            capacity: input.capacity,
            priceKobo,
            closed: input.closed ?? false,
          },
        });

        await this.audit.record(
          {
            actor,
            action: 'inventory.session_created',
            entityType: 'ExperienceSession',
            entityId: row.id,
            diff: {
              listingId,
              startsAt: row.startsAt.toISOString(),
              endsAt: row.endsAt.toISOString(),
              capacity: row.capacity,
              priceKobo: toApiKobo(row.priceKobo),
              closed: row.closed,
            },
            context,
          },
          tx,
        );

        return row;
      });

      return toExperienceSessionDto(created);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('CONFLICT', 409, { reason: 'duplicate_session' });
      }
      throw error;
    }
  }

  async updateExperienceSession(
    actor: PartnerActor,
    listingId: string,
    sessionId: string,
    input: UpdateExperienceSessionInput,
    context: AuditContext = {},
  ): Promise<ExperienceSessionDto> {
    await this.findPartnerListingForVertical(actor, listingId, 'EXPERIENCE', true);
    const current = await this.findExperienceSession(listingId, sessionId);

    const nextStartsAt =
      input.startsAt === undefined ? current.startsAt : new Date(input.startsAt);
    const nextEndsAt = input.endsAt === undefined ? current.endsAt : new Date(input.endsAt);
    if (nextEndsAt.getTime() <= nextStartsAt.getTime()) {
      throw new AppError('VALIDATION_ERROR', 400, { reason: 'invalid_time_range' });
    }

    if (input.capacity !== undefined && input.capacity < current.bookedSeats) {
      throw new AppError('CONFLICT', 409, {
        reason: 'capacity_below_booked',
        bookedSeats: current.bookedSeats,
      });
    }

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const row = await tx.experienceSession.update({
          where: { id: sessionId },
          data: {
            ...(input.startsAt === undefined ? {} : { startsAt: nextStartsAt }),
            ...(input.endsAt === undefined ? {} : { endsAt: nextEndsAt }),
            ...(input.capacity === undefined ? {} : { capacity: input.capacity }),
            ...(input.priceKobo === undefined
              ? {}
              : { priceKobo: fromApiKobo(input.priceKobo) }),
            ...(input.closed === undefined ? {} : { closed: input.closed }),
          },
        });

        await this.audit.record(
          {
            actor,
            action: 'inventory.session_updated',
            entityType: 'ExperienceSession',
            entityId: sessionId,
            diff: {
              listingId,
              changedFields: Object.keys(input),
            } as Prisma.InputJsonValue,
            context,
          },
          tx,
        );

        return row;
      });

      return toExperienceSessionDto(updated);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('CONFLICT', 409, { reason: 'duplicate_session' });
      }
      throw error;
    }
  }

  async deleteExperienceSession(
    actor: PartnerActor,
    listingId: string,
    sessionId: string,
    context: AuditContext = {},
  ): Promise<void> {
    await this.findPartnerListingForVertical(actor, listingId, 'EXPERIENCE', true);
    const current = await this.findExperienceSession(listingId, sessionId);

    const referenced = await this.prisma.bookingItem.count({
      where: { experienceSessionId: sessionId },
    });
    if (current.bookedSeats > 0 || referenced > 0) {
      throw new AppError('CONFLICT', 409, { reason: 'session_has_bookings' });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.experienceSession.delete({ where: { id: sessionId } });

      await this.audit.record(
        {
          actor,
          action: 'inventory.session_deleted',
          entityType: 'ExperienceSession',
          entityId: sessionId,
          diff: { listingId, startsAt: current.startsAt.toISOString() },
          context,
        },
        tx,
      );
    });
  }

  async getPartnerCalendar(
    actor: PartnerActor,
    listingId: string,
    query: PartnerCalendarQuery,
  ): Promise<PartnerCalendarDto> {
    const listing = await this.findPartnerListing(actor, listingId);
    const startDate = parseStayDate(query.from);
    const endDate = parseStayDate(query.to);
    const bounds = lagosDayBounds(query.from, query.to);

    const roomTypes =
      listing.vertical === 'STAY'
        ? await this.prisma.roomType.findMany({
            where: { listingId, isActive: true },
            include: {
              translations: true,
              inventory: {
                where: { date: { gte: startDate, lte: endDate } },
                orderBy: { date: 'asc' },
              },
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          })
        : [];

    const diningSlots =
      listing.vertical === 'DINING'
        ? await this.prisma.diningSlot.findMany({
            where: {
              listingId,
              startsAt: { gte: bounds.start, lte: bounds.end },
            },
            orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          })
        : [];

    const sessions =
      listing.vertical === 'EXPERIENCE'
        ? await this.prisma.experienceSession.findMany({
            where: {
              listingId,
              startsAt: { gte: bounds.start, lte: bounds.end },
            },
            orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          })
        : [];

    const bookingRows = await this.prisma.booking.findMany({
      where: {
        listingId,
        status: { in: [...ACTIVE_CALENDAR_BOOKING_STATUSES] },
        ...(listing.vertical === 'STAY'
          ? {
              checkInDate: { lte: endDate },
              checkOutDate: { gt: startDate },
            }
          : listing.vertical === 'DINING'
            ? {
                items: {
                  some: {
                    diningSlot: {
                      startsAt: { gte: bounds.start, lte: bounds.end },
                    },
                  },
                },
              }
            : {
                items: {
                  some: {
                    experienceSession: {
                      startsAt: { gte: bounds.start, lte: bounds.end },
                    },
                  },
                },
              }),
      },
      include: {
        guest: { select: { fullName: true } },
        items: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    const bookings: CalendarBookingDto[] = bookingRows.map((booking) => ({
      id: booking.id,
      reference: booking.reference,
      status: booking.status,
      source: booking.source,
      guestName: booking.guest?.fullName ?? booking.walkInName ?? 'Walk-in Guest',
      guestsCount: booking.guestsCount,
      checkInDate: booking.checkInDate === null ? null : toStayDateString(booking.checkInDate),
      checkOutDate:
        booking.checkOutDate === null ? null : toStayDateString(booking.checkOutDate),
      items: booking.items.map((item) => ({
        roomTypeId: item.roomTypeId,
        diningSlotId: item.diningSlotId,
        experienceSessionId: item.experienceSessionId,
        quantity: item.quantity,
      })),
    }));

    return {
      listingId,
      vertical: listing.vertical,
      from: query.from,
      to: query.to,
      roomTypes: roomTypes.map((roomType) => ({
        id: roomType.id,
        name: englishRoomTypeTranslation(roomType.translations)?.name ?? 'Untitled room type',
        maxGuests: roomType.maxGuests,
        totalUnits: roomType.totalUnits,
        basePriceKobo: toApiKobo(roomType.basePriceKobo),
        isActive: roomType.isActive,
        days: roomType.inventory.map(toRoomInventoryDayDto),
      })),
      diningSlots: diningSlots.map(toDiningSlotDto),
      sessions: sessions.map(toExperienceSessionDto),
      bookings,
    };
  }

  async getPublicAvailability(
    listingId: string,
    query: PublicAvailabilityQuery,
    locale: Locale,
  ): Promise<PublicAvailabilityDto> {
    const listing = await this.prisma.listing.findFirst({
      where: {
        id: listingId,
        status: 'APPROVED',
        deletedAt: null,
        partner: { status: 'VERIFIED' },
      },
    });
    if (listing === null) {
      throw listingNotFound();
    }

    if (listing.vertical === 'STAY') {
      if (
        query.roomTypeId === undefined ||
        query.from === undefined ||
        query.to === undefined
      ) {
        throw new AppError('VALIDATION_ERROR', 400, {
          reason: 'missing_stay_availability_params',
        });
      }
      validateStayRange(query.from, query.to);

      const roomType = await this.prisma.roomType.findFirst({
        where: {
          id: query.roomTypeId,
          listingId,
          isActive: true,
        },
        include: { translations: true },
      });
      if (roomType === null) {
        throw roomTypeNotFound();
      }

      const requested = roomType.translations.find((row) => row.locale === locale);
      const english = englishRoomTypeTranslation(roomType.translations);
      const chosen =
        requested !== undefined && requested.name.trim() !== '' ? requested : english;
      if (chosen === undefined) {
        throw roomTypeNotFound();
      }

      const startDate = parseStayDate(query.from);
      const endDate = parseStayDate(query.to);
      const rows = await this.prisma.roomInventory.findMany({
        where: {
          roomTypeId: roomType.id,
          date: { gte: startDate, lte: endDate },
        },
        orderBy: { date: 'asc' },
      });

      return {
        listingId,
        vertical: 'STAY',
        roomTypeId: roomType.id,
        roomType: {
          id: roomType.id,
          maxGuests: roomType.maxGuests,
          totalUnits: roomType.totalUnits,
          basePriceKobo: toApiKobo(roomType.basePriceKobo),
          translation: {
            locale: chosen.locale,
            name: chosen.name,
            description: chosen.description,
            isFallback: chosen.locale !== locale,
          },
        },
        from: query.from,
        to: query.to,
        dates: rows.map(toRoomInventoryDayDto),
      };
    }

    if (listing.vertical === 'DINING') {
      if (query.date === undefined) {
        throw new AppError('VALIDATION_ERROR', 400, {
          reason: 'missing_dining_availability_params',
        });
      }
      const bounds = lagosDayBounds(query.date);
      const slots = await this.prisma.diningSlot.findMany({
        where: {
          listingId,
          startsAt: { gte: bounds.start, lte: bounds.end },
        },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      });

      return {
        listingId,
        vertical: 'DINING',
        date: query.date,
        slots: slots.map(toDiningSlotDto),
      };
    }

    if (query.from === undefined || query.to === undefined) {
      throw new AppError('VALIDATION_ERROR', 400, {
        reason: 'missing_experience_availability_params',
      });
    }
    validateStayRange(query.from, query.to);
    const bounds = lagosDayBounds(query.from, query.to);
    const sessions = await this.prisma.experienceSession.findMany({
      where: {
        listingId,
        startsAt: { gte: bounds.start, lte: bounds.end },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });

    return {
      listingId,
      vertical: 'EXPERIENCE',
      from: query.from,
      to: query.to,
      sessions: sessions.map(toExperienceSessionDto),
    };
  }

  /**
   * Reserves stay inventory across `[checkIn, checkOut)` in a single conditional
   * `UPDATE ... RETURNING` (ARCHITECTURE.md 5.2, AGENTS.md rule 8).
   *
   * When any night in the range is missing, closed, or lacks `rooms` available
   * units, throws `ROOM_UNAVAILABLE` (409) and rolls back the transaction so no
   * partial night reservation can persist.
   */
  async reserveStay(
    input: ReserveStayInput,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservedStayNight[]> {
    assertPositiveInteger(input.rooms, 'invalid_rooms');
    const nightCount = diffStayDays(input.checkIn, input.checkOut);
    if (nightCount < 1 || nightCount >= MAX_RANGE_DAYS) {
      throw new AppError('VALIDATION_ERROR', 400, { reason: 'invalid_stay_dates' });
    }

    const checkInDate = parseStayDate(input.checkIn);
    const checkOutDate = parseStayDate(input.checkOut);

    const run = async (client: Prisma.TransactionClient): Promise<ReservedStayNight[]> => {
      const rows = await client.$queryRaw<RawRoomInventoryRow[]>`
        UPDATE "RoomInventory"
        SET "bookedUnits" = "bookedUnits" + ${input.rooms}
        WHERE "roomTypeId" = ${input.roomTypeId}
          AND "date" >= ${checkInDate}
          AND "date" < ${checkOutDate}
          AND "closed" = false
          AND "bookedUnits" + ${input.rooms} <= "totalUnits"
          AND EXISTS (
            SELECT 1
            FROM "RoomType" rt
            WHERE rt."id" = "RoomInventory"."roomTypeId"
              AND rt."isActive" = true
          )
        RETURNING "id", "date", "priceKobo"
      `;

      if (rows.length !== nightCount) {
        throw new AppError('ROOM_UNAVAILABLE', 409);
      }

      return [...rows]
        .sort((left, right) => left.date.getTime() - right.date.getTime())
        .map((row) => ({
          roomInventoryId: row.id,
          date: toStayDateString(row.date),
          priceKobo: BigInt(row.priceKobo),
        }));
    };

    if (tx !== undefined) {
      return run(tx);
    }
    return this.prisma.$transaction(run);
  }

  /**
   * Releases previously reserved stay units atomically, guarded by
   * `"bookedUnits" >= quantity` (ARCHITECTURE.md 5.2).
   */
  async releaseStay(
    input: ReleaseStayInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const run = async (client: Prisma.TransactionClient): Promise<void> => {
      if ('nights' in input) {
        if (input.nights.length === 0) {
          throw new AppError('VALIDATION_ERROR', 400, { reason: 'empty_release_nights' });
        }
        for (const night of input.nights) {
          assertPositiveInteger(night.quantity, 'invalid_rooms');
          const updated = await client.$queryRaw<RawIdRow[]>`
            UPDATE "RoomInventory"
            SET "bookedUnits" = "bookedUnits" - ${night.quantity}
            WHERE "id" = ${night.roomInventoryId}
              AND "bookedUnits" >= ${night.quantity}
            RETURNING "id"
          `;
          if (updated.length !== 1) {
            throw new AppError('CONFLICT', 409, { reason: 'inventory_release_mismatch' });
          }
        }
        return;
      }

      assertPositiveInteger(input.rooms, 'invalid_rooms');
      const nightCount = diffStayDays(input.checkIn, input.checkOut);
      if (nightCount < 1 || nightCount >= MAX_RANGE_DAYS) {
        throw new AppError('VALIDATION_ERROR', 400, { reason: 'invalid_stay_dates' });
      }
      const checkInDate = parseStayDate(input.checkIn);
      const checkOutDate = parseStayDate(input.checkOut);

      const updated = await client.$queryRaw<RawIdRow[]>`
        UPDATE "RoomInventory"
        SET "bookedUnits" = "bookedUnits" - ${input.rooms}
        WHERE "roomTypeId" = ${input.roomTypeId}
          AND "date" >= ${checkInDate}
          AND "date" < ${checkOutDate}
          AND "bookedUnits" >= ${input.rooms}
        RETURNING "id"
      `;

      if (updated.length !== nightCount) {
        throw new AppError('CONFLICT', 409, { reason: 'inventory_release_mismatch' });
      }
    };

    if (tx !== undefined) {
      await run(tx);
      return;
    }
    await this.prisma.$transaction(run);
  }

  /**
   * Reserves covers on a `DiningSlot` in one conditional `UPDATE ... RETURNING`
   * (ARCHITECTURE.md 5.2, AGENTS.md rule 8). Throws `SLOT_UNAVAILABLE` (409) when
   * the slot is missing, closed, or does not have enough remaining capacity.
   */
  async reserveDining(
    input: ReserveDiningInput,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservedDiningSlot> {
    assertPositiveInteger(input.partySize, 'invalid_party_size');

    const client = tx ?? this.prisma;
    const rows = await client.$queryRaw<RawDiningSlotRow[]>`
      UPDATE "DiningSlot"
      SET "bookedCovers" = "bookedCovers" + ${input.partySize}
      WHERE "id" = ${input.slotId}
        AND "closed" = false
        AND "bookedCovers" + ${input.partySize} <= "capacity"
      RETURNING "id", "listingId", "startsAt", "durationMins", "capacity", "bookedCovers"
    `;

    const row = rows[0];
    if (row === undefined) {
      throw new AppError('SLOT_UNAVAILABLE', 409);
    }

    return {
      slotId: row.id,
      listingId: row.listingId,
      startsAt: row.startsAt,
      durationMins: row.durationMins,
      capacity: row.capacity,
      bookedCovers: row.bookedCovers,
    };
  }

  /**
   * Releases previously reserved dining covers atomically, guarded by
   * `"bookedCovers" >= partySize`.
   */
  async releaseDining(
    input: ReleaseDiningInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    assertPositiveInteger(input.partySize, 'invalid_party_size');

    const client = tx ?? this.prisma;
    const rows = await client.$queryRaw<RawIdRow[]>`
      UPDATE "DiningSlot"
      SET "bookedCovers" = "bookedCovers" - ${input.partySize}
      WHERE "id" = ${input.slotId}
        AND "bookedCovers" >= ${input.partySize}
      RETURNING "id"
    `;

    if (rows.length !== 1) {
      throw new AppError('CONFLICT', 409, { reason: 'inventory_release_mismatch' });
    }
  }

  /**
   * Reserves seats on an `ExperienceSession` in one conditional
   * `UPDATE ... RETURNING` (ARCHITECTURE.md 5.2, AGENTS.md rule 8). Throws
   * `SESSION_UNAVAILABLE` (409) when the session is missing, closed, or full.
   */
  async reserveExperience(
    input: ReserveExperienceInput,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservedExperienceSession> {
    assertPositiveInteger(input.guests, 'invalid_guests');

    const client = tx ?? this.prisma;
    const rows = await client.$queryRaw<RawExperienceSessionRow[]>`
      UPDATE "ExperienceSession"
      SET "bookedSeats" = "bookedSeats" + ${input.guests}
      WHERE "id" = ${input.sessionId}
        AND "closed" = false
        AND "bookedSeats" + ${input.guests} <= "capacity"
      RETURNING "id", "listingId", "startsAt", "endsAt", "capacity", "bookedSeats", "priceKobo"
    `;

    const row = rows[0];
    if (row === undefined) {
      throw new AppError('SESSION_UNAVAILABLE', 409);
    }

    return {
      sessionId: row.id,
      listingId: row.listingId,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      capacity: row.capacity,
      bookedSeats: row.bookedSeats,
      priceKobo: BigInt(row.priceKobo),
    };
  }

  /**
   * Releases previously reserved experience seats atomically, guarded by
   * `"bookedSeats" >= guests`.
   */
  async releaseExperience(
    input: ReleaseExperienceInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    assertPositiveInteger(input.guests, 'invalid_guests');

    const client = tx ?? this.prisma;
    const rows = await client.$queryRaw<RawIdRow[]>`
      UPDATE "ExperienceSession"
      SET "bookedSeats" = "bookedSeats" - ${input.guests}
      WHERE "id" = ${input.sessionId}
        AND "bookedSeats" >= ${input.guests}
      RETURNING "id"
    `;

    if (rows.length !== 1) {
      throw new AppError('CONFLICT', 409, { reason: 'inventory_release_mismatch' });
    }
  }

  private async findPartnerListing(
    actor: PartnerActor,
    listingId: string,
  ): Promise<PartnerListingContext> {
    const row = await this.prisma.listing.findFirst({
      where: {
        id: listingId,
        partnerId: actor.staff.partnerId,
        deletedAt: null,
      },
      include: {
        experienceDetails: { select: { durationMins: true } },
      },
    });
    if (row === null) {
      throw listingNotFound();
    }
    return row;
  }

  private async findPartnerListingForVertical(
    actor: PartnerActor,
    listingId: string,
    expectedVertical: Vertical,
    forWrite: boolean,
  ): Promise<PartnerListingContext> {
    const listing = await this.findPartnerListing(actor, listingId);
    if (forWrite && listing.status === 'SUSPENDED') {
      throw listingSuspended();
    }
    if (listing.vertical !== expectedVertical) {
      throw new AppError('VALIDATION_ERROR', 400, {
        reason: 'vertical_mismatch',
        expected: expectedVertical,
        actual: listing.vertical,
      });
    }
    return listing;
  }

  private async findActiveRoomType(
    listingId: string,
    roomTypeId: string,
  ): Promise<RoomTypeWithTranslations> {
    const row = await this.prisma.roomType.findFirst({
      where: { id: roomTypeId, listingId, isActive: true },
      include: { translations: true },
    });
    if (row === null) {
      throw roomTypeNotFound();
    }
    return row;
  }

  private async findDiningSlot(listingId: string, slotId: string): Promise<DiningSlot> {
    const row = await this.prisma.diningSlot.findFirst({
      where: { id: slotId, listingId },
    });
    if (row === null) {
      throw diningSlotNotFound();
    }
    return row;
  }

  private async findExperienceSession(
    listingId: string,
    sessionId: string,
  ): Promise<ExperienceSession> {
    const row = await this.prisma.experienceSession.findFirst({
      where: { id: sessionId, listingId },
    });
    if (row === null) {
      throw sessionNotFound();
    }
    return row;
  }

  private async enqueueExtendInventory(roomTypeId: string): Promise<void> {
    try {
      await this.jobs.enqueue('extend-inventory', { roomTypeId });
    } catch (error) {
      logger.error({ roomTypeId, err: error }, 'failed to enqueue extend-inventory');
    }
  }
}
