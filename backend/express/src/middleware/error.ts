import type { NextFunction, Request, Response } from 'express';

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export function asyncHandler<T extends Request>(
  handler: (req: T, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: T, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

export function notFound(req: Request, _res: Response, next: NextFunction): void {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof ApiError) {
    res.status(error.status).json({ error: error.message, details: error.details });
    return;
  }
  const maybe = error as { code?: number; name?: string; message?: string };
  if (maybe?.code === 11000) {
    res.status(409).json({ error: 'A record with that identifier already exists.' });
    return;
  }
  if (maybe?.name === 'CastError') {
    res.status(400).json({ error: 'Invalid identifier.' });
    return;
  }
  console.error('[deal-api] unhandled error', error);
  res.status(500).json({ error: maybe?.message || 'Internal server error' });
}
