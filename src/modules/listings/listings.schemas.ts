import { z } from 'zod';

export const LISTING_STATUSES = [
  'DRAFT',
  'PENDING_REVIEW',
  'APPROVED',
  'REJECTED',
  'SUSPENDED',
  'ARCHIVED',
] as const;

export const LISTING_VERTICALS = ['STAY', 'DINING', 'EXPERIENCE'] as const;

export const BOOKING_MODES = ['INSTANT', 'REQUEST'] as const;

export const LISTING_LOCALES = ['en', 'pcm'] as const;

export const listingStatus = z.enum(LISTING_STATUSES);
export const listingVertical = z.enum(LISTING_VERTICALS);
export const bookingMode = z.enum(BOOKING_MODES);
export const listingLocale = z.enum(LISTING_LOCALES);

const name = z.string().trim().min(2).max(160);
const description = z.string().trim().min(10).max(5_000);
const state = z.string().trim().min(2).max(80);
const city = z.string().trim().min(1).max(80);
const area = z.string().trim().min(1).max(120);
const addressLine = z.string().trim().min(5).max(300);
const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);
const amenity = z.string().trim().min(1).max(40);
const amenities = z
  .array(amenity)
  .max(30)
  .transform((values) => [...new Set(values)]);
const timeOfDay = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm');

const stayDetailsCreate = z
  .object({
    propertyType: z.string().trim().min(2).max(60),
    checkInTime: timeOfDay,
    checkOutTime: timeOfDay,
    starRating: z.number().int().min(1).max(5).nullable().optional(),
  })
  .strict();

const stayDetailsUpdate = z
  .object({
    propertyType: z.string().trim().min(2).max(60).optional(),
    checkInTime: timeOfDay.optional(),
    checkOutTime: timeOfDay.optional(),
    starRating: z.number().int().min(1).max(5).nullable().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

const diningDetailsCreate = z
  .object({
    cuisine: z
      .array(z.string().trim().min(2).max(40))
      .min(1)
      .max(10)
      .transform((values) => [...new Set(values)]),
    priceRange: z.number().int().min(1).max(4).nullable().optional(),
    maxPartySize: z.number().int().min(1).max(50).optional(),
    reservationPointsCost: z.number().int().min(0).max(1_000_000).optional(),
  })
  .strict();

const diningDetailsUpdate = z
  .object({
    cuisine: z
      .array(z.string().trim().min(2).max(40))
      .min(1)
      .max(10)
      .transform((values) => [...new Set(values)])
      .optional(),
    priceRange: z.number().int().min(1).max(4).nullable().optional(),
    maxPartySize: z.number().int().min(1).max(50).optional(),
    reservationPointsCost: z.number().int().min(0).max(1_000_000).optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

const experienceDetailsCreate = z
  .object({
    category: z.string().trim().min(2).max(60),
    durationMins: z.number().int().min(15).max(10_080),
    meetingPoint: z.string().trim().min(2).max(200).nullable().optional(),
    minAge: z.number().int().min(0).max(99).nullable().optional(),
  })
  .strict();

const experienceDetailsUpdate = z
  .object({
    category: z.string().trim().min(2).max(60).optional(),
    durationMins: z.number().int().min(15).max(10_080).optional(),
    meetingPoint: z.string().trim().min(2).max(200).nullable().optional(),
    minAge: z.number().int().min(0).max(99).nullable().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

const baseCreateShape = {
  name,
  description,
  state,
  city,
  area: area.optional(),
  addressLine,
  latitude: latitude.optional(),
  longitude: longitude.optional(),
  amenities: amenities.optional(),
  bookingMode: bookingMode.optional(),
};

/** Create body. The vertical decides which detail object is required. */
export const createListingSchema = z
  .discriminatedUnion('vertical', [
    z
      .object({
        ...baseCreateShape,
        vertical: z.literal('STAY'),
        stayDetails: stayDetailsCreate,
      })
      .strict(),
    z
      .object({
        ...baseCreateShape,
        vertical: z.literal('DINING'),
        diningDetails: diningDetailsCreate,
      })
      .strict(),
    z
      .object({
        ...baseCreateShape,
        vertical: z.literal('EXPERIENCE'),
        experienceDetails: experienceDetailsCreate,
      })
      .strict(),
  ])
  .refine(
    (body) => (body.latitude === undefined) === (body.longitude === undefined),
    {
      message: 'latitude and longitude must be provided together',
      path: ['latitude'],
    },
  );

export type CreateListingInput = z.infer<typeof createListingSchema>;

export const updateListingSchema = z
  .object({
    state: state.optional(),
    city: city.optional(),
    area: area.nullable().optional(),
    addressLine: addressLine.optional(),
    latitude: latitude.nullable().optional(),
    longitude: longitude.nullable().optional(),
    amenities: amenities.optional(),
    bookingMode: bookingMode.optional(),
    stayDetails: stayDetailsUpdate.optional(),
    diningDetails: diningDetailsUpdate.optional(),
    experienceDetails: experienceDetailsUpdate.optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

export type UpdateListingInput = z.infer<typeof updateListingSchema>;

export const listingTranslationSchema = z
  .object({
    name,
    description,
  })
  .strict();

export type ListingTranslationInput = z.infer<typeof listingTranslationSchema>;

export const listingPointsSettingsSchema = z
  .object({
    acceptsPoints: z.boolean(),
    maxPointsPercent: z.number().int().min(0).max(100).optional(),
  })
  .strict();

export type ListingPointsSettingsInput = z.infer<typeof listingPointsSettingsSchema>;

export const listingReasonSchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .strict();

export type ListingReasonInput = z.infer<typeof listingReasonSchema>;

export const listPartnerListingsQuerySchema = z
  .object({
    status: listingStatus.optional(),
    vertical: listingVertical.optional(),
    limit: z.string().optional(),
    cursor: z.string().optional(),
  })
  .strict();

export type ListPartnerListingsQuery = z.infer<typeof listPartnerListingsQuerySchema>;

export const listAdminListingsQuerySchema = z
  .object({
    status: listingStatus.optional(),
    vertical: listingVertical.optional(),
    partnerId: z.uuid().optional(),
    limit: z.string().optional(),
    cursor: z.string().optional(),
  })
  .strict();

export type ListAdminListingsQuery = z.infer<typeof listAdminListingsQuerySchema>;

export const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number];

export const IMAGE_CONTENT_EXTENSIONS: Record<ImageContentType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const imageUploadUrlSchema = z
  .object({
    fileName: z.string().trim().min(1).max(200),
    contentType: z.enum(IMAGE_CONTENT_TYPES),
  })
  .strict();

export type ImageUploadUrlInput = z.infer<typeof imageUploadUrlSchema>;

const uuidSegment = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const imagePathPattern = new RegExp(
  `^listings/${uuidSegment}/${uuidSegment}\\.(jpg|jpeg|png|webp)$`,
  'i',
);

export const createListingImageSchema = z
  .object({
    path: z.string().trim().max(300).regex(imagePathPattern),
    altText: z.string().trim().min(1).max(200).nullable().optional(),
    sortOrder: z.number().int().min(0).max(9_999).optional(),
  })
  .strict();

export type CreateListingImageInput = z.infer<typeof createListingImageSchema>;

export const updateListingImageSchema = z
  .object({
    altText: z.string().trim().min(1).max(200).nullable().optional(),
    sortOrder: z.number().int().min(0).max(9_999).optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

export type UpdateListingImageInput = z.infer<typeof updateListingImageSchema>;

export const listingIdSchema = z.uuid();
export const imageIdSchema = z.uuid();
export const listingSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const translationDtoSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  isMachineTranslated: z.boolean(),
  reviewedAt: z.iso.datetime().nullable(),
});

export type TranslationDto = z.infer<typeof translationDtoSchema>;

const listingImagesSchema = z.array(
  z.object({
    id: z.uuid(),
    url: z.url(),
    altText: z.string().nullable(),
    sortOrder: z.number().int(),
  }),
);

export type ListingImageDto = z.infer<typeof listingImagesSchema>[number];

const stayDetailsDtoSchema = z.object({
  propertyType: z.string().min(2),
  checkInTime: z.string().min(5),
  checkOutTime: z.string().min(5),
  starRating: z.number().int().nullable(),
});

const diningDetailsDtoSchema = z.object({
  cuisine: z.array(z.string().min(2)),
  priceRange: z.number().int().nullable(),
  maxPartySize: z.number().int(),
  reservationPointsCost: z.number().int(),
});

const experienceDetailsDtoSchema = z.object({
  category: z.string().min(2),
  durationMins: z.number().int(),
  meetingPoint: z.string().nullable(),
  minAge: z.number().int().nullable(),
});

export type StayDetailsDto = z.infer<typeof stayDetailsDtoSchema>;
export type DiningDetailsDto = z.infer<typeof diningDetailsDtoSchema>;
export type ExperienceDetailsDto = z.infer<typeof experienceDetailsDtoSchema>;
export type ListingDetailsDto = StayDetailsDto | DiningDetailsDto | ExperienceDetailsDto;

export const detailsDtoSchema = z.union([
  stayDetailsDtoSchema,
  diningDetailsDtoSchema,
  experienceDetailsDtoSchema,
]);

const partnerListingSummarySchema = z.object({
  id: z.uuid(),
  slug: z.string().min(1),
  vertical: listingVertical,
  status: listingStatus,
  name: z.string().min(1),
  state: z.string().min(1),
  city: z.string().min(1),
  coverImageUrl: z.url().nullable(),
  rejectionReason: z.string().nullable(),
  updatedAt: z.iso.datetime(),
});

export type PartnerListingSummaryDto = z.infer<typeof partnerListingSummarySchema>;

export const partnerListingListResponseSchema = z.object({
  data: z.array(partnerListingSummarySchema),
  nextCursor: z.string().nullable(),
});

const partnerListingDetailSchema = z.object({
  id: z.uuid(),
  slug: z.string().min(1),
  vertical: listingVertical,
  status: listingStatus,
  bookingMode: bookingMode,
  state: z.string().min(1),
  city: z.string().min(1),
  area: z.string().nullable(),
  addressLine: z.string().min(1),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  amenities: z.array(z.string()),
  acceptsPoints: z.boolean(),
  maxPointsPercent: z.number().int(),
  coverImageUrl: z.url().nullable(),
  ratingAvg: z.number(),
  ratingCount: z.number().int(),
  rejectionReason: z.string().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  translations: z.object({
    en: translationDtoSchema.nullable(),
    pcm: translationDtoSchema.nullable(),
  }),
  images: listingImagesSchema,
  details: detailsDtoSchema.nullable(),
});

export type PartnerListingDetailDto = z.infer<typeof partnerListingDetailSchema>;

export const partnerListingDetailResponseSchema = z.object({ data: partnerListingDetailSchema });

const publicListingSchema = z.object({
  id: z.uuid(),
  slug: z.string().min(1),
  vertical: listingVertical,
  bookingMode: bookingMode,
  state: z.string().min(1),
  city: z.string().min(1),
  area: z.string().nullable(),
  addressLine: z.string().min(1),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  amenities: z.array(z.string()),
  acceptsPoints: z.boolean(),
  maxPointsPercent: z.number().int(),
  ratingAvg: z.number(),
  ratingCount: z.number().int(),
  coverImageUrl: z.url().nullable(),
  images: listingImagesSchema,
  details: detailsDtoSchema.nullable(),
  translation: z.object({
    locale: listingLocale,
    name: z.string().min(1),
    description: z.string().min(1),
    isFallback: z.boolean(),
  }),
  partner: z.object({ id: z.uuid(), businessName: z.string().min(1) }),
});

export type PublicListingDto = z.infer<typeof publicListingSchema>;

export const publicListingResponseSchema = z.object({ data: publicListingSchema });

const adminListingSummarySchema = z.object({
  id: z.uuid(),
  slug: z.string().min(1),
  vertical: listingVertical,
  status: listingStatus,
  name: z.string().min(1),
  state: z.string().min(1),
  city: z.string().min(1),
  coverImageUrl: z.url().nullable(),
  rejectionReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  partner: z.object({
    id: z.uuid(),
    businessName: z.string().min(1),
    status: z.enum(['PENDING_REVIEW', 'VERIFIED', 'REJECTED', 'SUSPENDED']),
    hasSubaccount: z.boolean(),
  }),
});

export type AdminListingSummaryDto = z.infer<typeof adminListingSummarySchema>;

export const adminListingListResponseSchema = z.object({
  data: z.array(adminListingSummarySchema),
  nextCursor: z.string().nullable(),
});

const adminListingDetailSchema = adminListingSummarySchema.omit({ partner: true }).extend({
  bookingMode: bookingMode,
  area: z.string().nullable(),
  addressLine: z.string().min(1),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  amenities: z.array(z.string()),
  acceptsPoints: z.boolean(),
  maxPointsPercent: z.number().int(),
  ratingAvg: z.number(),
  ratingCount: z.number().int(),
  reviewedAt: z.iso.datetime().nullable(),
  translations: z.object({
    en: translationDtoSchema.nullable(),
    pcm: translationDtoSchema.nullable(),
  }),
  images: listingImagesSchema,
  details: detailsDtoSchema.nullable(),
  partner: z.object({
    id: z.uuid(),
    businessName: z.string().min(1),
    contactEmail: z.string().min(3),
    contactPhone: z.string().nullable(),
    status: z.enum(['PENDING_REVIEW', 'VERIFIED', 'REJECTED', 'SUSPENDED']),
    hasSubaccount: z.boolean(),
    paystackSubaccountCode: z.string().nullable(),
  }),
});

export type AdminListingDetailDto = z.infer<typeof adminListingDetailSchema>;

export const adminListingDetailResponseSchema = z.object({ data: adminListingDetailSchema });

export const listingSubmitResponseSchema = partnerListingDetailResponseSchema;
export const listingPointsSettingsResponseSchema = z.object({
  data: z.object({
    acceptsPoints: z.boolean(),
    maxPointsPercent: z.number().int(),
  }),
});
export const imageUploadUrlResponseSchema = z.object({
  data: z.object({
    path: z.string().min(1),
    signedUrl: z.url(),
    token: z.string().min(1),
    publicUrl: z.url(),
  }),
});
export const listingImageResponseSchema = z.object({
  data: z.object({
    id: z.uuid(),
    url: z.url(),
    altText: z.string().nullable(),
    sortOrder: z.number().int(),
  }),
});
export const listingTranslationResponseSchema = z.object({
  data: translationDtoSchema,
});
