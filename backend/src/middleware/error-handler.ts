import type { ErrorRequestHandler } from 'express';
import { AppError } from '../shared/errors.js';

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof AppError) {
    return void res.status(error.status).json(error.toBody());
  }
  if (error?.type === 'entity.parse.failed') {
    return void res.status(400).json({
      error: { code: 'INVALID_REQUEST', message: 'The request body is not valid JSON.' },
    });
  }
  console.error(error);
  res.status(500).json({
    error: { code: 'INTERNAL', message: 'Something went wrong on our side. Please try again.' },
  });
};
