import type { z } from 'zod';
import { AppError } from '../shared/errors.js';

export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError(400, 'INVALID_REQUEST', result.error.issues[0].message);
  }
  return result.data;
}
