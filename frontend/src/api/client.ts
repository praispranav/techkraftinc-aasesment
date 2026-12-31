import type { Catalog, HoldRequest, Order } from './types';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** Place in the waiting room. */
    public position?: number,
  ) {
    super(message);
  }
}

/**
 * A lost connection or a still-running request can be retried with the same key.
 * Any other answer is stored under that key, so the next attempt needs a new one.
 */
export const keepsKey = (error: ApiError) => error.code === 'OFFLINE' || error.code === 'REQUEST_IN_PROGRESS';

const OFFLINE = 'We could not reach the server. Check your connection and try again.';

export const newKey = (): string =>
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
      throw new ApiError(
        response.status,
        data?.error?.code ?? 'UNKNOWN',
        data?.error?.message ?? OFFLINE,
        data?.error?.position,
      );
    }
    return data as T;
  }
}

const withDeadline = (order: Order): Order => ({ ...order, deadline: Date.now() + order.expiresInSeconds * 1000 });

export const api = {
  login: (phone: string) => request<{ phone: string }>('POST', '/login', null, { phone }),
  tickets: (phone: string) => request<Catalog>('GET', '/tickets', phone),
  orders: async (phone: string) => {
    const orders = await request<{ active: Order | null; confirmed: Order[] }>('GET', '/orders', phone);
    return { ...orders, active: orders.active && withDeadline(orders.active) };
  },
  hold: (phone: string, selection: HoldRequest, key = newKey()) =>
    request<Order>('POST', '/orders', phone, selection, key).then(withDeadline),
  retry: (phone: string, id: string, key = newKey()) =>
    request<Order>('POST', `/orders/${id}/retry`, phone, {}, key).then(withDeadline),
  pay: (phone: string, id: string, outcome: 'success' | 'fail', key = newKey()) =>
    request<Order>('POST', `/orders/${id}/pay`, phone, { outcome }, key),
  release: (phone: string, id: string) => request<Order>('DELETE', `/orders/${id}`, phone),
};
