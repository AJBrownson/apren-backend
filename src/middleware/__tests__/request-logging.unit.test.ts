import { describe, expect, it } from 'vitest';
import { logLevelFor } from '../request-logging.js';

describe('logLevelFor', () => {
  it('logs a successful request at info', () => {
    expect(logLevelFor(200, false)).toBe('info');
    expect(logLevelFor(304, false)).toBe('info');
  });

  it('logs a client error at warn', () => {
    expect(logLevelFor(400, false)).toBe('warn');
    expect(logLevelFor(429, false)).toBe('warn');
  });

  it('logs a server error or a thrown error at error', () => {
    expect(logLevelFor(500, false)).toBe('error');
    expect(logLevelFor(200, true)).toBe('error');
  });
});
