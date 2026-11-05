import { z } from 'zod';

const stateName = z.string().trim().min(2).max(80);
const cityName = z.string().trim().min(1).max(80);

export const createLocationSchema = z
  .object({
    state: stateName,
    city: cityName,
  })
  .strict();

export type CreateLocationInput = z.infer<typeof createLocationSchema>;

export const updateLocationSchema = z
  .object({
    state: stateName.optional(),
    city: cityName.optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'At least one field must be provided',
  });

export type UpdateLocationInput = z.infer<typeof updateLocationSchema>;

export const listLocationsQuerySchema = z
  .object({
    state: stateName.optional(),
  })
  .strict();

export type ListLocationsQuery = z.infer<typeof listLocationsQuerySchema>;

export const publicLocationsResponseSchema = z.object({
  data: z.array(
    z.object({
      state: z.string().min(2),
      cities: z.array(z.string().min(1)),
    }),
  ),
});

export const adminLocationsResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.uuid(),
      state: z.string().min(2),
      city: z.string().min(1),
    }),
  ),
});

export const adminLocationResponseSchema = z.object({
  data: z.object({
    id: z.uuid(),
    state: z.string().min(2),
    city: z.string().min(1),
  }),
});
