import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { HTTP } from '../config/constants.js';

/** Only accept well formed ids from callers; otherwise issue our own. */
const ACCEPTED_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Gives every request an id, echoes it back in the response header and on the
 * logger, so logs and error envelopes are traceable end to end.
 */
export function requestId(): RequestHandler {
  return (req, res, next) => {
    const incoming = req.header(HTTP.REQUEST_ID_HEADER);
    const id = incoming !== undefined && ACCEPTED_ID.test(incoming) ? incoming : randomUUID();
    req.requestId = id;
    res.setHeader(HTTP.REQUEST_ID_HEADER, id);
    next();
  };
}
