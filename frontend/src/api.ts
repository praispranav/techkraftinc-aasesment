export type Tier = 'VIP' | 'FRONT_ROW' | 'GA';
export type SeatStatus = 'available' | 'held' | 'sold' | 'yours';

export interface Seat {
  id: number;
  tier: Exclude<Tier, 'GA'>;
  row: 'A' | 'B' | 'C' | 'D';
  number: number;
  label: string;
  priceCents: number;
  status: SeatStatus;
}

export interface Catalog {
  event: { name: string; startsAt: string; venue: string };
  maxPerOrder: number;
  tiers: { tier: Tier; priceCents: number; total: number; available: number }[];
  seats: Seat[];
}

export interface Order {
  id: string;
  status: 'HOLDING' | 'PAYING' | 'CONFIRMED' | 'RELEASED' | 'EXPIRED';
  totalCents: number;
  expiresInSeconds: number;
  confirmedAt: string | null;
  items: { ticketId: number; tier: Tier; label: string; priceCents: number }[];
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const OFFLINE = 'We could not reach the server. Check your connection and try again.';

export const newKey = () =>
  globalThis.crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

async function request<T>(method: string, path: string, phone: string | null, body?: unknown, key?: string): Promise<T> {
  const headers: Record<string, string> = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (phone) headers['X-User-Phone'] = phone;
  if (key) headers['Idempotency-Key'] = key;

  // A write with an idempotency key is safe to resend, so retry once if the network drops.
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    } catch {
      if (key && attempt < 2) continue;
      throw new ApiError(0, 'OFFLINE', OFFLINE);
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || data === null) {
      throw new ApiError(response.status, data?.error?.code ?? 'UNKNOWN', data?.error?.message ?? OFFLINE);
    }
    return data as T;
  }
}

export const api = {
  login: (phone: string) => request<{ phone: string }>('POST', '/login', null, { phone }),
  tickets: (phone: string) => request<Catalog>('GET', '/tickets', phone),
  orders: (phone: string) => request<{ active: Order | null; confirmed: Order[] }>('GET', '/orders', phone),
  hold: (phone: string, seatIds: number[], gaQuantity: number) =>
    request<Order>('POST', '/orders', phone, { seatIds, gaQuantity }, newKey()),
  pay: (phone: string, id: string, outcome: 'success' | 'fail') =>
    request<Order>('POST', `/orders/${id}/pay`, phone, { outcome }, newKey()),
  release: (phone: string, id: string) => request<Order>('DELETE', `/orders/${id}`, phone),
};

export const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
export const TIER_NAME: Record<Tier, string> = { VIP: 'VIP', FRONT_ROW: 'Front Row', GA: 'General admission' };
