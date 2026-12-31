import { Router } from 'express';
import { z } from 'zod';
import { phoneSchema } from '../../middleware/auth.js';
import { parse } from '../../middleware/validate.js';

export const authRouter = Router();

authRouter.post('/login', (req, res) => {
  const { phone } = parse(z.object({ phone: phoneSchema }), req.body ?? {});
  res.json({ phone });
});
