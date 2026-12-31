import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import type { Catalog, Order } from '../../api/types';

const POLL_MS = 3000;

/** Server state: availability, the user's active hold and their bookings. */
export function useBooking(phone: string | null) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [active, setActive] = useState<Order | null>(null);
  const [confirmed, setConfirmed] = useState<Order[]>([]);
  const [loadError, setLoadError] = useState('');
  // Bumped on every local change, so a poll that started earlier cannot undo it.
  const version = useRef(0);

  const refresh = useCallback(async () => {
    const startedAt = version.current;
    try {
      const [tickets, orders] = await Promise.all([
        api.tickets(phone ?? ''),
        phone ? api.orders(phone) : Promise.resolve({ active: null, confirmed: [] as Order[] }),
      ]);
      if (startedAt !== version.current) return;
      setCatalog(tickets);
      setActive((old) => {
        const next = orders.active;
        // Keep the same object unless the server's end time really differs from ours.
        const seats = (order: Order) => order.items.map((item) => item.ticketId).join();
        if (next) {
          const same = old?.id === next.id && seats(old) === seats(next) && Math.abs(old.deadline - next.deadline) < 3000;
          return same ? old : next;
        }
        // A lapsed hold stays on screen so checkout can say that time ran out.
        // One that ended early (released in another tab) or was paid does not.
        const lapsed = old && Date.now() >= old.deadline - 2000;
        return lapsed && !orders.confirmed.some((o) => o.id === old.id) ? old : null;
      });
      setConfirmed(orders.confirmed);
      setLoadError('');
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [phone]);

  // Poll so seats taken by other people show up without a reload.
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => document.visibilityState === 'visible' && void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  /** Applies a change made on this device straight away. */
  const replaceActive = useCallback((order: Order | null) => {
    version.current++;
    setActive(order);
  }, []);

  const forget = useCallback(() => {
    version.current++;
    setActive(null);
    setConfirmed([]);
  }, []);

  return { catalog, active, confirmed, loadError, refresh, replaceActive, forget };
}
