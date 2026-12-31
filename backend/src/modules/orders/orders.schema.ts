import { z } from 'zod';
import { MAX_SEATS_PER_ORDER, MAX_STANDING_PER_ORDER } from '../../config/rules.js';

const total = (b: { rows: { quantity: number }[]; gaQuantity: number }) =>
  b.rows.reduce((sum, r) => sum + r.quantity, b.gaQuantity);

export const holdOrderSchema = z
  .object({
    rows: z
      .array(z.object({ row: z.string().regex(/^[A-Z]$/), quantity: z.number().int().min(1).max(MAX_SEATS_PER_ORDER) }))
      .max(MAX_SEATS_PER_ORDER)
      .default([]),
    /** Must the seats in each row be side by side? Required when a row has two or more. */
    together: z.boolean().optional(),
    gaQuantity: z.number().int().min(0)
      .max(MAX_STANDING_PER_ORDER, `You can buy up to ${MAX_STANDING_PER_ORDER} standing tickets per order.`)
      .default(0),
  })
  .refine((b) => new Set(b.rows.map((r) => r.row)).size === b.rows.length, 'Each row can only be listed once.')
  .refine((b) => total(b) >= 1, 'Choose at least one ticket.')
  .refine((b) => total({ ...b, gaQuantity: 0 }) <= MAX_SEATS_PER_ORDER, `You can buy up to ${MAX_SEATS_PER_ORDER} seats per order.`)
  .refine(
    (b) => b.together !== undefined || b.rows.every((r) => r.quantity === 1),
    'Say whether your seats must be together.',
  );

export const payOrderSchema = z.object({
  outcome: z.enum(['success', 'fail']).default('success'),
});

export const orderIdSchema = z.uuid();
