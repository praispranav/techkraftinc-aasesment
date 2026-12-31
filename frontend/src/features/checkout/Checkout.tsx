import { useRef, useState } from 'react';
import { api, ApiError, keepsKey, newKey } from '../../api/client';
import type { Order } from '../../api/types';
import { OrderLines } from '../../components/OrderLines';
import { money } from '../../lib/format';
import { useCountdown } from './useCountdown';

interface Props {
  phone: string;
  order: Order;
  onPaid: (order: Order) => void;
  onClosed: (message: string) => void;
  onRetry: () => void;
}

export function Checkout({ phone, order, onPaid, onClosed, onRetry }: Props) {
  const [timedOut, setTimedOut] = useState(false);
  const [busy, setBusy] = useState<'pay' | 'release' | null>(null);
  const [error, setError] = useState('');
  // Kept across a lost connection, so paying again cannot charge twice.
  const payKey = useRef(newKey());
  const left = useCountdown(order.deadline);

  async function pay(outcome: 'success' | 'fail') {
    if (busy) return;
    setBusy('pay');
    setError('');
    try {
      onPaid(await api.pay(phone, order.id, outcome, payKey.current));
    } catch (e) {
      const problem = e as ApiError;
      if (!keepsKey(problem)) payKey.current = newKey();
      if (['HOLD_EXPIRED', 'CHECKOUT_CLOSED'].includes(problem.code)) setTimedOut(true);
      else if (['ORDER_RELEASED', 'SEATS_GONE'].includes(problem.code)) onClosed(problem.message);
      else setError(problem.message);
    } finally {
      setBusy(null);
    }
  }

  async function release() {
    setBusy('release');
    try {
      await api.release(phone, order.id);
      onClosed(order.held ? 'Your tickets were released.' : 'Checkout cancelled.');
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  if ((left === 0 || timedOut) && !busy) {
    return (
      <section className="card narrow">
        <h1>{order.held ? 'Time ran out' : 'Checkout closed'}</h1>
        <p>{order.held ? 'Your tickets were released and you have not been charged.' : 'It was open for too long. You have not been charged.'}</p>
        <button className="primary" onClick={onRetry}>Get the same seats again</button>
        <button className="secondary" onClick={() => onClosed('')}>Choose different tickets</button>
      </section>
    );
  }

  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return (
    <section className="card narrow">
      <h1>Complete your booking</h1>
      {order.held ? (
        <p className={`timer ${left <= 60 ? 'urgent' : ''}`}>
          <strong>These tickets are held for you.</strong><br />
          Time left to pay: <strong className="mono">{clock}</strong><br />
          <span className="small">If it runs out they go back on sale and you are not charged.</span>
        </p>
      ) : (
        <p className="notice">These are proposed seats, not reserved. Plenty are left, and they become yours when you pay.</p>
      )}
      <OrderLines order={order} />
      {order.held && (
        <p className="muted small">We picked these seats in your rows. To change rows, release them and choose again.</p>
      )}
      {error && <p className="notice error" role="alert">{error}</p>}
      <button className="primary" disabled={busy !== null} onClick={() => void pay('success')}>
        {busy === 'pay' ? 'Processing payment…' : `Pay ${money(order.totalCents)}`}
      </button>
      <button className="secondary" disabled={busy !== null} onClick={release}>{order.held ? 'Release tickets' : 'Cancel'}</button>
      <button className="secondary" disabled={busy !== null} onClick={() => void pay('fail')}>Demo: fail this payment</button>
      <p className="muted small">Payments are simulated. No card is needed.</p>
    </section>
  );
}
