import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors.js';

/** Unmatched routes still return the API.md error envelope. */
export const notFound: RequestHandler = (req, _res, next) => {
  next(new AppError('NOT_FOUND', 404, { method: req.method, path: req.path }));
};
