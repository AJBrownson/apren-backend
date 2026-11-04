import { describe, expect, it } from 'vitest';
import { AppError, errorMessageFor, isAppError } from '../errors.js';

describe('AppError', () => {
  it('uses the documented default status for each code', () => {
    expect(new AppError('ROOM_UNAVAILABLE').httpStatus).toBe(409);
    expect(new AppError('UNAUTHENTICATED').httpStatus).toBe(401);
    expect(new AppError('RATE_LIMITED').httpStatus).toBe(429);
    expect(new AppError('INTERNAL_ERROR').httpStatus).toBe(500);
  });

  it('keeps an explicit status, details and English fallback message', () => {
    const error = new AppError('VALIDATION_ERROR', 422, { field: 'checkIn' });
    expect(error.httpStatus).toBe(422);
    expect(error.details).toEqual({ field: 'checkIn' });
    expect(error.message).toBe(errorMessageFor('VALIDATION_ERROR'));
    expect(isAppError(error)).toBe(true);
  });

  it('does not treat an ordinary Error as an AppError', () => {
    expect(isAppError(new Error('boom'))).toBe(false);
    expect(isAppError({ code: 'FORBIDDEN' })).toBe(false);
  });
});
