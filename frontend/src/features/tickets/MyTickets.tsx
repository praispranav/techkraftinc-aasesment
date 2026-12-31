import type { Catalog, Order } from '../../api/types';
import { OrderLines } from '../../components/OrderLines';
import { TicketQr } from '../../components/TicketQr';
import { eventDate } from '../../lib/format';

export function MyTickets({ event, orders, onFind }: { event: Catalog['event']; orders: Order[]; onFind: () => void }) {
  return (
    <section className="narrow stack">
      <h1>My tickets</h1>
      {orders.length === 0 && (
        <div className="card">
          <p>You have no tickets yet.</p>
          <button className="primary" onClick={onFind}>Find tickets</button>
        </div>
      )}
      {orders.map((order) => (
        <article className="card" key={order.id}>
          <h2>{event.name}</h2>
          <p className="muted">{eventDate(event)} · {event.venue}</p>
          <p className="muted">Booking {order.id.slice(0, 8).toUpperCase()}</p>
          <OrderLines order={order} />
          <TicketQr event={event} order={order} />
        </article>
      ))}
    </section>
  );
}
