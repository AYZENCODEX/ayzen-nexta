import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { DomainError } from '../../db/errors';

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'not_found', message: 'Route not found' } });
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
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
  if (e?.type === 'entity.parse.failed' || e?.type === 'entity.too.large') {
    return void res
      .status(e.status ?? 400)
      .json({ error: { code: 'bad_request', message: 'Invalid request body' } });
  }
  console.error(err);
  const message =
    process.env.NODE_ENV === 'production' || !(err instanceof Error) ? 'Internal error' : err.message;
  res.status(500).json({ error: { code: 'internal', message } });
};
