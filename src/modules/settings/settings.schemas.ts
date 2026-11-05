import { z } from 'zod';

/** `PUT /v1/admin/settings/:key`. The key-specific schema validates `value` next. */
export const putSettingSchema = z.object({ value: z.json() }).strict();

export type PutSettingInput = z.infer<typeof putSettingSchema>;

/** Response shape shared by the settings endpoints and their contract tests. */
export const settingResponseSchema = z.object({
  data: z.object({ key: z.string().min(1), value: z.json() }),
});
