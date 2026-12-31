import type { Catalog, Order } from '../../api/types';
import { OrderLines } from '../../components/OrderLines';
import { TicketQr } from '../../components/TicketQr';
import { eventDate } from '../../lib/format';

interface Props {
  event: Catalog['event'];
  order: Order;
  onViewTickets: () => void;
  onBookMore: () => void;
}

export function SuccessPage({ event, order, onViewTickets, onBookMore }: Props) {
  return (
    <section className="card narrow">
      <p className="success-mark" aria-hidden="true">✓</p>
      <h1>You're going to {event.name}</h1>
      <p className="muted">Booking {order.id.slice(0, 8).toUpperCase()} · {eventDate(event)}</p>
      <OrderLines order={order} />
      <TicketQr event={event} order={order} />
      <button className="primary" onClick={onViewTickets}>View my tickets</button>
      <button className="secondary" onClick={onBookMore}>Book more</button>
    </section>
  );
}
