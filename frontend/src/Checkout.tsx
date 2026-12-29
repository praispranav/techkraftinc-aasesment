import { useEffect, useState } from 'react';
import { api, ApiError, money, type Order } from './api';

/** Counts down from the server's remaining time, so the device clock does not matter. */
function useCountdown(seconds: number) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const deadline = Date.now() + seconds * 1000;
    const update = () => setLeft(Math.max(0, Math.round((deadline - Date.now()) / 1000)));
    update();
    const timer = setInterval(update, 500);
    return () => clearInterval(timer);
  }, [seconds]);
  return left;
}

export function OrderLines({ order }: { order: Order }) {
  return (
    <ul className="lines">
      {order.items.map((item) => (
        <li key={item.ticketId}><span>{item.label}</span><span className="mono">{money(item.priceCents)}</span></li>
      ))}
      <li className="total"><span>Total (USD)</span><span className="mono">{money(order.totalCents)}</span></li>
    </ul>
  );
}

interface Props {
  phone: string;
  order: Order;
  onPaid: (order: Order) => void;
  onClosed: (message: string) => void;
}

export function Checkout({ phone, order, onPaid, onClosed }: Props) {
  const [busy, setBusy] = useState<'pay' | 'release' | null>(null);
  const [fail, setFail] = useState(false);
  const [error, setError] = useState('');
  const left = useCountdown(order.expiresInSeconds);

  async function pay() {
    setBusy('pay');
    setError('');
    try {
      onPaid(await api.pay(phone, order.id, fail ? 'fail' : 'success'));
    } catch (e) {
      const problem = e as ApiError;
      if (problem.code === 'HOLD_EXPIRED') onClosed(problem.message);
      else setError(problem.message);
    } finally {
      setBusy(null);
    }
  }

  async function release() {
    setBusy('release');
    try {
      await api.release(phone, order.id);
      onClosed('Your tickets were released.');
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  if (left === 0 && !busy) {
    return (
      <section className="card narrow">
        <h1>Time ran out</h1>
        <p>Your tickets were released and you have not been charged.</p>
        <button className="primary" onClick={() => onClosed('')}>Choose tickets again</button>
      </section>
    );
  }

  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return (
    <section className="card narrow">
      <h1>Complete your booking</h1>
      <p className={`timer ${left <= 60 ? 'urgent' : ''}`}>Tickets held for you: <strong className="mono">{clock}</strong></p>
      <OrderLines order={order} />
      <label className="check">
        <input type="checkbox" checked={fail} onChange={(e) => setFail(e.target.checked)} />
        Demo: make this payment fail
      </label>
      {error && <p className="notice error" role="alert">{error}</p>}
      <button className="primary" disabled={busy !== null} onClick={pay}>
        {busy === 'pay' ? 'Processing payment…' : `Pay ${money(order.totalCents)}`}
      </button>
      <button className="secondary" disabled={busy !== null} onClick={release}>Release tickets</button>
      <p className="muted small">Payments are simulated. No card is needed.</p>
    </section>
  );
}
