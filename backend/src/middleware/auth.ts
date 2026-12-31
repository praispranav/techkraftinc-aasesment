import type { Request } from 'express';
import { z } from 'zod';
import { AppError } from '../shared/errors.js';

// Mock login: the mobile number is the user id. There is deliberately no OTP or session.
export const phoneSchema = z.string().regex(/^\+[1-9]\d{7,14}$/);

export function getOptionalUserId(req: Request): string | null {
  const parsed = phoneSchema.safeParse(req.get('X-User-Phone'));
  return parsed.success ? parsed.data : null;
}

export function requireUserId(req: Request): string {
  const phone = getOptionalUserId(req);
  if (!phone) {
    throw new AppError(401, 'LOGIN_REQUIRED', 'Please log in with your mobile number.');
  }
  return phone;
}
