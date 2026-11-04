/** Request properties attached by our middleware. `log` comes from pino-http. */
declare namespace Express {
  interface Request {
    requestId: string;
  }
}
