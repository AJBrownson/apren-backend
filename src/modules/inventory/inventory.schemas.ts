import { z } from 'zod';
import { diffStayDays, isValidStayDate } from '../../lib/time.js';

export const MAX_RANGE_DAYS = 366;

export const roomTypeIdSchema = z.uuid();
export const diningSlotIdSchema = z.uuid();
export const experienceSessionIdSchema = z.uuid();

const roomTypeName = z.string().trim().min(2).max(120);
const roomTypeDescription = z.string().trim().min(2).max(2_000);
const positiveKobo = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

export const stayDateSchema = z
  .string()
  .trim()
  .refine(isValidStayDate, { message: 'Expected valid YYYY-MM-DD calendar date' });

const roomTypeTranslationInputSchema = z
  .object({
    name: roomTypeName,
    description: roomTypeDescription.nullable().optional(),
  })
  .strict();

export const createRoomTypeSchema = z
  .object({
    name: roomTypeName,
    description: roomTypeDescription.nullable().optional(),
    maxGuests: z.number().int().min(1).max(50),
    totalUnits: z.number().int().min(1).max(1_000),
    basePriceKobo: positiveKobo,
    translations: z
      .object({
        pcm: roomTypeTranslationInputSchema.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type CreateRoomTypeInput = z.infer<typeof createRoomTypeSchema>;

export const updateRoomTypeSchema = z
  .object({
    name: roomTypeName.optional(),
    description: roomTypeDescription.nullable().optional(),
    maxGuests: z.number().int().min(1).max(50).optional(),
    totalUnits: z.number().int().min(1).max(1_000).optional(),
    basePriceKobo: positiveKobo.optional(),
    translations: z
      .object({
        en: roomTypeTranslationInputSchema.optional(),
        pcm: roomTypeTranslationInputSchema.optional(),
      })
      .strict()
      .refine((translations) => Object.keys(translations).length > 0, {
        message: 'At least one locale must be provided in translations',
      })
      .optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

export type UpdateRoomTypeInput = z.infer<typeof updateRoomTypeSchema>;

export const listRoomTypesQuerySchema = z
  .object({
    includeInactive: z.enum(['true', 'false']).optional(),
  })
  .strict();

export type ListRoomTypesQuery = z.infer<typeof listRoomTypesQuerySchema>;

export const bulkRoomInventorySchema = z
  .object({
    from: stayDateSchema,
    to: stayDateSchema,
    totalUnits: z.number().int().min(1).max(1_000).optional(),
    priceKobo: positiveKobo.optional(),
    closed: z.boolean().optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.totalUnits !== undefined ||
      body.priceKobo !== undefined ||
      body.closed !== undefined,
    {
      message: 'At least one of totalUnits, priceKobo or closed must be provided',
    },
  )
  .refine(
    (body) => {
      const days = diffStayDays(body.from, body.to);
      return days >= 0 && days < MAX_RANGE_DAYS;
    },
    {
      message: `from must not be after to and range must not exceed ${MAX_RANGE_DAYS} days`,
      path: ['to'],
    },
  );

export type BulkRoomInventoryInput = z.infer<typeof bulkRoomInventorySchema>;

export const partnerCalendarQuerySchema = z
  .object({
    from: stayDateSchema,
    to: stayDateSchema,
  })
  .strict()
  .refine(
    (query) => {
      const days = diffStayDays(query.from, query.to);
      return days >= 0 && days < MAX_RANGE_DAYS;
    },
    {
      message: `from must not be after to and range must not exceed ${MAX_RANGE_DAYS} days`,
      path: ['to'],
    },
  );

export type PartnerCalendarQuery = z.infer<typeof partnerCalendarQuerySchema>;

export const createDiningSlotSchema = z
  .object({
    startsAt: z.iso.datetime(),
    durationMins: z.number().int().min(15).max(480).optional(),
    capacity: z.number().int().min(1).max(500),
    closed: z.boolean().optional(),
  })
  .strict();

export type CreateDiningSlotInput = z.infer<typeof createDiningSlotSchema>;

export const updateDiningSlotSchema = z
  .object({
    startsAt: z.iso.datetime().optional(),
    durationMins: z.number().int().min(15).max(480).optional(),
    capacity: z.number().int().min(1).max(500).optional(),
    closed: z.boolean().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

export type UpdateDiningSlotInput = z.infer<typeof updateDiningSlotSchema>;

export const listPartnerWindowQuerySchema = z
  .object({
    from: stayDateSchema.optional(),
    to: stayDateSchema.optional(),
  })
  .strict()
  .refine(
    (query) => {
      if (query.from === undefined || query.to === undefined) {
        return true;
      }
      const days = diffStayDays(query.from, query.to);
      return days >= 0 && days < MAX_RANGE_DAYS;
    },
    {
      message: `from must not be after to and range must not exceed ${MAX_RANGE_DAYS} days`,
      path: ['to'],
    },
  );

export type ListPartnerWindowQuery = z.infer<typeof listPartnerWindowQuerySchema>;

export const createExperienceSessionSchema = z
  .object({
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime().optional(),
    capacity: z.number().int().min(1).max(500),
    priceKobo: positiveKobo,
    closed: z.boolean().optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.endsAt === undefined || Date.parse(body.endsAt) > Date.parse(body.startsAt),
    {
      message: 'endsAt must be after startsAt',
      path: ['endsAt'],
    },
  );

export type CreateExperienceSessionInput = z.infer<typeof createExperienceSessionSchema>;

export const updateExperienceSessionSchema = z
  .object({
    startsAt: z.iso.datetime().optional(),
    endsAt: z.iso.datetime().optional(),
    capacity: z.number().int().min(1).max(500).optional(),
    priceKobo: positiveKobo.optional(),
    closed: z.boolean().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

export type UpdateExperienceSessionInput = z.infer<typeof updateExperienceSessionSchema>;

export const publicAvailabilityQuerySchema = z
  .object({
    roomTypeId: z.uuid().optional(),
    from: stayDateSchema.optional(),
    to: stayDateSchema.optional(),
    date: stayDateSchema.optional(),
    lang: z.string().optional(),
  })
  .strict();

export type PublicAvailabilityQuery = z.infer<typeof publicAvailabilityQuerySchema>;

const roomTypeTranslationDtoSchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable(),
});

export type RoomTypeTranslationDto = z.infer<typeof roomTypeTranslationDtoSchema>;

export const roomTypeDtoSchema = z.object({
  id: z.uuid(),
  listingId: z.uuid(),
  name: z.string().min(1),
  description: z.string().nullable(),
  maxGuests: z.number().int(),
  totalUnits: z.number().int(),
  basePriceKobo: z.number().int(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  translations: z.object({
    en: roomTypeTranslationDtoSchema.nullable(),
    pcm: roomTypeTranslationDtoSchema.nullable(),
  }),
});

export type RoomTypeDto = z.infer<typeof roomTypeDtoSchema>;

export const roomTypeResponseSchema = z.object({ data: roomTypeDtoSchema });
export const roomTypeListResponseSchema = z.object({ data: z.array(roomTypeDtoSchema) });

export const roomInventoryDayDtoSchema = z.object({
  date: stayDateSchema,
  totalUnits: z.number().int(),
  bookedUnits: z.number().int(),
  availableUnits: z.number().int(),
  priceKobo: z.number().int(),
  closed: z.boolean(),
  available: z.boolean(),
});

export type RoomInventoryDayDto = z.infer<typeof roomInventoryDayDtoSchema>;

export const bulkRoomInventoryResponseSchema = z.object({
  data: z.object({
    roomTypeId: z.uuid(),
    from: stayDateSchema,
    to: stayDateSchema,
    daysUpdated: z.number().int(),
    days: z.array(roomInventoryDayDtoSchema),
  }),
});

export type BulkRoomInventoryResultDto = z.infer<typeof bulkRoomInventoryResponseSchema>['data'];

export const diningSlotDtoSchema = z.object({
  id: z.uuid(),
  listingId: z.uuid(),
  startsAt: z.iso.datetime(),
  durationMins: z.number().int(),
  capacity: z.number().int(),
  bookedCovers: z.number().int(),
  availableCovers: z.number().int(),
  closed: z.boolean(),
  available: z.boolean(),
});

export type DiningSlotDto = z.infer<typeof diningSlotDtoSchema>;

export const diningSlotResponseSchema = z.object({ data: diningSlotDtoSchema });
export const diningSlotListResponseSchema = z.object({ data: z.array(diningSlotDtoSchema) });

export const experienceSessionDtoSchema = z.object({
  id: z.uuid(),
  listingId: z.uuid(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  capacity: z.number().int(),
  bookedSeats: z.number().int(),
  availableSeats: z.number().int(),
  priceKobo: z.number().int(),
  closed: z.boolean(),
  available: z.boolean(),
});

export type ExperienceSessionDto = z.infer<typeof experienceSessionDtoSchema>;

export const experienceSessionResponseSchema = z.object({ data: experienceSessionDtoSchema });
export const experienceSessionListResponseSchema = z.object({
  data: z.array(experienceSessionDtoSchema),
});

export const calendarBookingItemDtoSchema = z.object({
  roomTypeId: z.uuid().nullable(),
  diningSlotId: z.uuid().nullable(),
  experienceSessionId: z.uuid().nullable(),
  quantity: z.number().int(),
});

export const calendarBookingDtoSchema = z.object({
  id: z.uuid(),
  reference: z.string().min(1),
  status: z.string().min(1),
  source: z.enum(['ONLINE', 'PARTNER_MANUAL']),
  guestName: z.string().min(1),
  guestsCount: z.number().int(),
  checkInDate: stayDateSchema.nullable(),
  checkOutDate: stayDateSchema.nullable(),
  items: z.array(calendarBookingItemDtoSchema),
});

export type CalendarBookingDto = z.infer<typeof calendarBookingDtoSchema>;

export const partnerCalendarRoomTypeDtoSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  maxGuests: z.number().int(),
  totalUnits: z.number().int(),
  basePriceKobo: z.number().int(),
  isActive: z.boolean(),
  days: z.array(roomInventoryDayDtoSchema),
});

export type PartnerCalendarRoomTypeDto = z.infer<typeof partnerCalendarRoomTypeDtoSchema>;

export const partnerCalendarDtoSchema = z.object({
  listingId: z.uuid(),
  vertical: z.enum(['STAY', 'DINING', 'EXPERIENCE']),
  from: stayDateSchema,
  to: stayDateSchema,
  roomTypes: z.array(partnerCalendarRoomTypeDtoSchema),
  diningSlots: z.array(diningSlotDtoSchema),
  sessions: z.array(experienceSessionDtoSchema),
  bookings: z.array(calendarBookingDtoSchema),
});

export type PartnerCalendarDto = z.infer<typeof partnerCalendarDtoSchema>;

export const partnerCalendarResponseSchema = z.object({ data: partnerCalendarDtoSchema });

export const publicStayAvailabilitySchema = z.object({
  listingId: z.uuid(),
  vertical: z.literal('STAY'),
  roomTypeId: z.uuid(),
  roomType: z.object({
    id: z.uuid(),
    maxGuests: z.number().int(),
    totalUnits: z.number().int(),
    basePriceKobo: z.number().int(),
    translation: z.object({
      locale: z.enum(['en', 'pcm']),
      name: z.string().min(1),
      description: z.string().nullable(),
      isFallback: z.boolean(),
    }),
  }),
  from: stayDateSchema,
  to: stayDateSchema,
  dates: z.array(roomInventoryDayDtoSchema),
});

export const publicDiningAvailabilitySchema = z.object({
  listingId: z.uuid(),
  vertical: z.literal('DINING'),
  date: stayDateSchema,
  slots: z.array(diningSlotDtoSchema),
});

export const publicExperienceAvailabilitySchema = z.object({
  listingId: z.uuid(),
  vertical: z.literal('EXPERIENCE'),
  from: stayDateSchema,
  to: stayDateSchema,
  sessions: z.array(experienceSessionDtoSchema),
});

export const publicAvailabilitySchema = z.discriminatedUnion('vertical', [
  publicStayAvailabilitySchema,
  publicDiningAvailabilitySchema,
  publicExperienceAvailabilitySchema,
]);

export type PublicAvailabilityDto = z.infer<typeof publicAvailabilitySchema>;

export const publicAvailabilityResponseSchema = z.object({
  data: publicAvailabilitySchema,
});
