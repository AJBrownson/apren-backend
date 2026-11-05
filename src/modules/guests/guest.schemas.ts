import { z } from 'zod';

/** E.164. Local Nigerian formats are converted client-side; the API stores one shape. */
export const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;

const locale = z.enum(['en', 'pcm']);

/**
 * Body for `POST /v1/auth/bootstrap`. Email deliberately is not accepted: it comes
 * from Supabase, never from the client.
 */
export const bootstrapSchema = z
  .object({
    fullName: z.string().trim().min(1).max(120),
    phone: z.string().trim().regex(PHONE_PATTERN).optional(),
    preferredLocale: locale.optional(),
  })
  .strict();

export type BootstrapInput = z.infer<typeof bootstrapSchema>;

export const updateMeSchema = z
  .object({
    fullName: z.string().trim().min(1).max(120).optional(),
    phone: z.string().trim().regex(PHONE_PATTERN).nullable().optional(),
    preferredLocale: locale.optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

export type UpdateMeInput = z.infer<typeof updateMeSchema>;

const guestProfileSchema = z.object({
  role: z.literal('guest'),
  id: z.uuid(),
  email: z.email(),
  fullName: z.string().min(1),
  phone: z.string().nullable(),
  preferredLocale: locale,
  pointsBalance: z.number().int().min(0),
  emailVerifiedAt: z.iso.datetime().nullable(),
});

const partnerProfileSchema = z.object({
  role: z.literal('partner'),
  staffId: z.uuid(),
  email: z.string().min(1),
  fullName: z.string().min(1),
  staffRole: z.enum(['OWNER', 'MANAGER', 'FRONT_DESK']),
  partner: z.object({
    id: z.uuid(),
    businessName: z.string().min(1),
    status: z.enum(['PENDING_REVIEW', 'VERIFIED', 'REJECTED', 'SUSPENDED']),
  }),
});

const adminProfileSchema = z.object({
  role: z.literal('admin'),
  id: z.uuid(),
  email: z.string().min(1),
  fullName: z.string().min(1),
  adminRole: z.enum(['SUPER', 'REVIEWER', 'FINANCE', 'SUPPORT']),
});

/** Mirrors the `GET /v1/me` contract in API.md; tests parse responses with it. */
export const meResponseSchema = z.discriminatedUnion('role', [
  guestProfileSchema,
  partnerProfileSchema,
  adminProfileSchema,
]);

export type MeResponse = z.infer<typeof meResponseSchema>;
export type GuestProfile = z.infer<typeof guestProfileSchema>;
