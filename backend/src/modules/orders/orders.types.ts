import type { Tier } from '../tickets/tickets.types.js';

export type OrderStatus = 'HOLDING' | 'PAYING' | 'CONFIRMED' | 'RELEASED' | 'EXPIRED';

export interface OrderItem {
  ticketId: number;
  tier: Tier;
  label: string;
  priceCents: number;
}

export interface Order {
  id: string;
  status: OrderStatus;
  totalCents: number;
  /** False when nothing is reserved yet: items then describe the request, not seats. */
  held: boolean;
  /** Computed by the database so a wrong clock on the client cannot matter. */
  expiresInSeconds: number;
  confirmedAt: string | null;
  /** Set on a retry: did the buyer get exactly the seats they had before? */
  sameSeats?: boolean;
  items: OrderItem[];
}

/** What a buyer asks for: rows and quantities, never particular seats. */
export interface OrderRequest {
  /** `seats` are the proposed ticket ids while nothing is held. */
  rows: { row: string; quantity: number; seats?: number[] }[];
  together: boolean;
  gaQuantity: number;
}
