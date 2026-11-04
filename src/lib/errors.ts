/**
 * Error codes are the contract with the frontend (API.md). Never rely on message
 * text: the frontend maps `code` to English or Pidgin copy.
 */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'EMAIL_NOT_VERIFIED',
  'ROOM_UNAVAILABLE',
  'SLOT_UNAVAILABLE',
  'SESSION_UNAVAILABLE',
  'LISTING_NOT_BOOKABLE',
  'INSUFFICIENT_POINTS',
  'POINTS_NOT_ACCEPTED',
  'POINTS_CAP_EXCEEDED',
  'INVALID_STATE_TRANSITION',
  'HOLD_EXPIRED',
  'PAYMENT_AMOUNT_MISMATCH',
  'PAYMENT_FAILED',
  'CANCELLATION_NOT_ALLOWED',
  'PARTNER_NOT_VERIFIED',
  'SUBACCOUNT_MISSING',
  'AI_SEARCH_UNAVAILABLE',
  'IDEMPOTENCY_KEY_REQUIRED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** English fallback text. The frontend translates by code, so this is never shown directly. */
const ERROR_MESSAGES: Record<ErrorCode, string> = {
  VALIDATION_ERROR: 'The request is not valid.',
  UNAUTHENTICATED: 'Authentication is required.',
  FORBIDDEN: 'You are not allowed to do that.',
  NOT_FOUND: 'The requested resource was not found.',
  CONFLICT: 'The request conflicts with the current state.',
  RATE_LIMITED: 'Too many requests. Please try again shortly.',
  EMAIL_NOT_VERIFIED: 'Verify your email address before booking.',
  ROOM_UNAVAILABLE: 'That room is no longer available for the selected dates.',
  SLOT_UNAVAILABLE: 'That dining slot is no longer available.',
  SESSION_UNAVAILABLE: 'That experience session is no longer available.',
  LISTING_NOT_BOOKABLE: 'This listing cannot be booked right now.',
  INSUFFICIENT_POINTS: 'You do not have enough points.',
  POINTS_NOT_ACCEPTED: 'This listing does not accept points.',
  POINTS_CAP_EXCEEDED: 'That many points cannot be applied to this booking.',
  INVALID_STATE_TRANSITION: 'The booking cannot move to that status.',
  HOLD_EXPIRED: 'The hold on this booking has expired.',
  PAYMENT_AMOUNT_MISMATCH: 'The payment amount does not match the booking.',
  PAYMENT_FAILED: 'The payment did not succeed.',
  CANCELLATION_NOT_ALLOWED: 'This booking can no longer be cancelled.',
  PARTNER_NOT_VERIFIED: 'The partner is not verified yet.',
  SUBACCOUNT_MISSING: 'The partner has no payment subaccount yet.',
  AI_SEARCH_UNAVAILABLE: 'AI search is not available right now.',
  IDEMPOTENCY_KEY_REQUIRED: 'An Idempotency-Key header is required.',
  INTERNAL_ERROR: 'Something went wrong on our side.',
  SERVICE_UNAVAILABLE: 'The service is temporarily unavailable.',
};

const DEFAULT_HTTP_STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  EMAIL_NOT_VERIFIED: 403,
  ROOM_UNAVAILABLE: 409,
  SLOT_UNAVAILABLE: 409,
  SESSION_UNAVAILABLE: 409,
  LISTING_NOT_BOOKABLE: 409,
  INSUFFICIENT_POINTS: 409,
  POINTS_NOT_ACCEPTED: 400,
  POINTS_CAP_EXCEEDED: 400,
  INVALID_STATE_TRANSITION: 409,
  HOLD_EXPIRED: 409,
  PAYMENT_AMOUNT_MISMATCH: 409,
  PAYMENT_FAILED: 402,
  CANCELLATION_NOT_ALLOWED: 409,
  PARTNER_NOT_VERIFIED: 403,
  SUBACCOUNT_MISSING: 409,
  AI_SEARCH_UNAVAILABLE: 503,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
};

/** A typed, client-safe error. Thrown by services and formatted by the error middleware. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly details: unknown;

  constructor(
    code: ErrorCode,
    httpStatus: number = DEFAULT_HTTP_STATUS[code],
    details?: unknown,
    message: string = ERROR_MESSAGES[code],
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function errorMessageFor(code: ErrorCode): string {
  return ERROR_MESSAGES[code];
}
