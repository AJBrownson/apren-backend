/** Shared limits. Values that a business owner may want to change live in AppSetting instead. */
export const HTTP = {
  JSON_BODY_LIMIT: '1mb',
  REQUEST_ID_HEADER: 'x-request-id',
  RATE_LIMIT_WINDOW_MS: 60_000,
  RATE_LIMIT_MAX: 120,
  API_PREFIX: '/v1',
} as const;

export const PAGINATION = {
  DEFAULT_LIMIT: 20,
  MAX_LIMIT: 100,
} as const;
