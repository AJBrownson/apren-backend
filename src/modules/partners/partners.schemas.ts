import { z } from 'zod';
import { BANK_CODE_PATTERN, NUBAN_PATTERN, PHONE_PATTERN } from '../../lib/validation.js';

/** The three partner-side roles (API.md: OWNER and MANAGER run the business). */
export const STAFF_ROLES = ['OWNER', 'MANAGER', 'FRONT_DESK'] as const;

export const PARTNER_STATUSES = ['PENDING_REVIEW', 'VERIFIED', 'REJECTED', 'SUSPENDED'] as const;

const staffRole = z.enum(STAFF_ROLES);
const partnerStatus = z.enum(PARTNER_STATUSES);

/** `POST /v1/partners/register`. Email comes from Supabase, never from the body. */
export const registerPartnerSchema = z
  .object({
    businessName: z.string().trim().min(2).max(160),
    fullName: z.string().trim().min(1).max(120),
    contactEmail: z.email().optional(),
    contactPhone: z.string().trim().regex(PHONE_PATTERN).optional(),
  })
  .strict();

export type RegisterPartnerInput = z.infer<typeof registerPartnerSchema>;

export const updatePartnerProfileSchema = z
  .object({
    businessName: z.string().trim().min(2).max(160).optional(),
    contactEmail: z.email().optional(),
    contactPhone: z.string().trim().regex(PHONE_PATTERN).nullable().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

export type UpdatePartnerProfileInput = z.infer<typeof updatePartnerProfileSchema>;

/**
 * `POST /v1/partner/bank-details`. The full account number is used for the
 * provider calls and then discarded; only the last four digits are stored.
 */
export const bankDetailsSchema = z
  .object({
    bankCode: z.string().trim().regex(BANK_CODE_PATTERN),
    accountNumber: z.string().trim().regex(NUBAN_PATTERN),
  })
  .strict();

export type BankDetailsInput = z.infer<typeof bankDetailsSchema>;

export const createStaffSchema = z
  .object({
    email: z.email(),
    fullName: z.string().trim().min(1).max(120),
    role: staffRole,
  })
  .strict();

export type CreateStaffInput = z.infer<typeof createStaffSchema>;

export const updateStaffSchema = z
  .object({
    fullName: z.string().trim().min(1).max(120).optional(),
    role: staffRole.optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;

export const partnerReasonSchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .strict();

export type PartnerReasonInput = z.infer<typeof partnerReasonSchema>;

export const listPartnersQuerySchema = z
  .object({
    status: partnerStatus.optional(),
    limit: z.string().optional(),
    cursor: z.string().optional(),
  })
  .strict();

export type ListPartnersQuery = z.infer<typeof listPartnersQuerySchema>;

const bankSummaryShape = {
  bankCode: z.string().nullable(),
  bankAccountLast4: z.string().length(4).nullable(),
  bankAccountName: z.string().nullable(),
};

const staffMemberSchema = z.object({
  id: z.uuid(),
  email: z.string().min(3),
  fullName: z.string().min(1),
  role: staffRole,
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
});

/** Public shape of a partner-side staff row; `authUserId` is never exposed. */
export type StaffMemberDto = z.infer<typeof staffMemberSchema>;

const partnerProfileSchema = z.object({
  role: z.literal('partner'),
  partner: z.object({
    id: z.uuid(),
    businessName: z.string().min(2),
    contactEmail: z.string().min(3),
    contactPhone: z.string().nullable(),
    status: partnerStatus,
    ...bankSummaryShape,
    subaccountCode: z.string().nullable(),
    verifiedAt: z.iso.datetime().nullable(),
    rejectionReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  }),
  staff: z.object({
    id: z.uuid(),
    email: z.string().min(3),
    fullName: z.string().min(1),
    role: staffRole,
  }),
});

export type PartnerProfileDto = z.infer<typeof partnerProfileSchema>;

export const partnerProfileResponseSchema = z.object({ data: partnerProfileSchema });

export const staffListResponseSchema = z.object({
  data: z.array(staffMemberSchema),
});

export const bankDetailsResponseSchema = z.object({
  data: z.object({
    bankCode: z.string().min(3),
    bankAccountLast4: z.string().length(4),
    bankAccountName: z.string().min(1),
    subaccountCode: z.string().min(1),
  }),
});

export const banksResponseSchema = z.object({
  data: z.array(z.object({ name: z.string().min(1), code: z.string().min(1) })),
});

const adminPartnerSummarySchema = z.object({
  id: z.uuid(),
  businessName: z.string().min(2),
  contactEmail: z.string().min(3),
  contactPhone: z.string().nullable(),
  status: partnerStatus,
  ...bankSummaryShape,
  paystackSubaccountCode: z.string().nullable(),
  verifiedAt: z.iso.datetime().nullable(),
  rejectionReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export type AdminPartnerSummaryDto = z.infer<typeof adminPartnerSummarySchema>;

export const adminPartnerListResponseSchema = z.object({
  data: z.array(adminPartnerSummarySchema),
  nextCursor: z.string().nullable(),
});

export const adminPartnerDetailResponseSchema = z.object({
  data: adminPartnerSummarySchema.extend({ staff: z.array(staffMemberSchema) }),
});

export type AdminPartnerDetailDto = z.infer<typeof adminPartnerDetailResponseSchema>['data'];
