export type Tier = 'VIP' | 'FRONT_ROW' | 'GA';
export type SeatStatus = 'available' | 'held' | 'sold' | 'yours';

export interface Seat {
  id: number;
  tier: Exclude<Tier, 'GA'>;
  row: string;
  number: number;
  label: string;
  priceCents: number;
  status: SeatStatus;
}

export interface Catalog {
  event: { name: string; startsAt: string; venue: string; timeZone: string };
  holdSeconds: number;
  maxSeats: number;
  maxStanding: number;
  tiers: { tier: Tier; priceCents: number; total: number; available: number }[];
  seats: Seat[];
}

export interface Order {
  id: string;
  status: 'HOLDING' | 'PAYING' | 'CONFIRMED' | 'RELEASED' | 'EXPIRED';
  totalCents: number;
  /** False when nothing is reserved yet: items then describe the request, not seats. */
  held: boolean;
  expiresInSeconds: number;
  /** Device time when the hold ends, fixed when the order was received. */
  deadline: number;
  confirmedAt: string | null;
  /** Set after booking again: were these exactly the previous seats? */
  sameSeats?: boolean;
  items: { ticketId: number; tier: Tier; label: string; priceCents: number }[];
}

export interface HoldRequest {
  rows: { row: string; quantity: number }[];
  together: boolean;
  gaQuantity: number;
}
