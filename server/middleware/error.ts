import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { DomainError } from '../../db/errors';
import { logger } from '../lib/logger';

export const notFound: RequestHandler = (req, res) => {
  res.status(404).json({ error: { code: 'not_found', message: 'Route not found' } });
};

/** Errors that mean "the client sent something bad", not "the server broke": no stack trace needed. */
const isClientError = (err: unknown) => {
  const e = err as { type?: string; status?: number };
  return e?.type === 'entity.parse.failed' || e?.type === 'entity.too.large';
};

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof DomainError) {
    return void res.status(err.status).json({ error: { code: err.code, message: err.message } });
  }
  if (err instanceof ZodError) {
    return void res
      .status(400)
      .json({ error: { code: 'bad_request', message: 'Invalid request', details: err.issues } });
  }
  const e = err as { type?: string; status?: number };
  if (isClientError(err)) {
    return void res
      .status(e.status ?? 400)
      .json({ error: { code: 'bad_request', message: 'Invalid request body' } });
  }
  // One structured line with the request id, method, route pattern and status.
  // The error object goes through the redaction pass, so a driver error that
  // echoes the DSN, or a body captured on an exception, cannot dump a credential
  // into the platform log.
  const log = req.log ?? logger;
  log.error('unhandled request error', {
    method: req.method,
    route: req.route?.path ? `${req.baseUrl ?? ''}${req.route.path}` : undefined,
    url: req.originalUrl.split('?')[0],
    status: 500,
    userId: (req as { user?: { id?: string } }).user?.id,
    err,
  });
  const message =
    process.env.NODE_ENV === 'production' || !(err instanceof Error) ? 'Internal error' : err.message;
  res.status(500).json({ error: { code: 'internal', message } });
};
