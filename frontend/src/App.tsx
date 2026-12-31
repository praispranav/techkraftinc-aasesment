import { useCallback, useRef, useState } from 'react';
import { api, ApiError, keepsKey, newKey } from './api/client';
import type { Order } from './api/types';
import { Header, type View } from './components/Header';
import { Login } from './features/auth/Login';
import { BookingPage } from './features/booking/BookingPage';
import { WaitingRoom } from './features/booking/WaitingRoom';
import { useBooking } from './features/booking/useBooking';
import { useSelection } from './features/booking/useSelection';
import { Checkout } from './features/checkout/Checkout';
import { SuccessPage } from './features/checkout/SuccessPage';
import { MyTickets } from './features/tickets/MyTickets';

export function App() {
  const [phone, setPhone] = useState(() => localStorage.getItem('phone'));
  const [askLogin, setAskLogin] = useState<'hold' | 'login' | null>(null);
  const [view, setView] = useState<View>('book');
  const [paid, setPaid] = useState<Order | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [queue, setQueue] = useState<number | null>(null);
  const leftQueue = useRef(false);
  const { catalog, active, confirmed, loadError, refresh, replaceActive, forget } = useBooking(phone);
  const notify = useCallback((message: string) => setNotice(message), []);
  const selection = useSelection(catalog, notify);
  // The same key is reused only while the same request might still have gone through.
  const holdKey = useRef({ request: '', key: '' });

  /** Opens a checkout: for the current selection, or again for one that timed out. */
  async function hold(as: string, timedOut?: string) {
    setBusy(true);
    setNotice('');
    const wanted = selection.request();
    const request = JSON.stringify([as, timedOut ?? wanted]);
    if (holdKey.current.request !== request) holdKey.current = { request, key: newKey() };
    leftQueue.current = false;
    try {
      // In a rush the server queues us: keep asking until it is our turn.
      for (;;) {
        try {
          const order = timedOut
            ? await api.retry(as, timedOut, holdKey.current.key)
            : await api.hold(as, wanted, holdKey.current.key);
          replaceActive(order);
          if (timedOut) {
            setNotice(order.sameSeats
              ? 'You have the same seats again.'
              : 'Someone else wants some of your earlier seats, so we picked others. Check them before you pay.');
          }
          break;
        } catch (e) {
          if ((e as ApiError).code !== 'WAITING_ROOM') throw e;
          setQueue((e as ApiError).position ?? 1);
          await new Promise((done) => setTimeout(done, 2000));
          if (leftQueue.current) return;
        }
      }
      holdKey.current.request = '';
      if (!timedOut) selection.clear();
      window.scrollTo(0, 0);
    } catch (e) {
      const problem = e as ApiError;
      if (!keepsKey(problem)) holdKey.current.request = '';
      setNotice(problem.message);
      if (timedOut) replaceActive(null);
    } finally {
      setQueue(null);
      setBusy(false);
      void refresh();
    }
  }

  const leaveQueue = () => {
    leftQueue.current = true;
    setQueue(null);
  };

  function login(value: string) {
    localStorage.setItem('phone', value);
    forget();
    setPhone(value);
    const reason = askLogin;
    setAskLogin(null);
    if (reason === 'hold') void hold(value);
  }

  function logout() {
    if (active?.held && !window.confirm('You have tickets on hold. They stay held until the timer ends. Log out?')) return;
    leaveQueue();
    localStorage.removeItem('phone');
    forget();
    setPhone(null);
    setPaid(null);
    setView('book');
  }

  function go(next: View) {
    setPaid(null);
    setNotice('');
    setView(next);
  }

  /** Leaves checkout, after payment or when the hold is over. */
  function closeCheckout(message: string) {
    replaceActive(null);
    setNotice(message);
    void refresh();
  }

  let page;
  if (!catalog) {
    page = <section className="card narrow"><p>{loadError || 'Loading tickets…'}</p></section>;
  } else if (paid) {
    page = <SuccessPage event={catalog.event} order={paid} onViewTickets={() => go('tickets')} onBookMore={() => go('book')} />;
  } else if (view === 'tickets') {
    page = <MyTickets event={catalog.event} orders={confirmed} onFind={() => go('book')} />;
  } else if (active && phone) {
    page = (
      <Checkout key={active.id} phone={phone} order={active} onClosed={closeCheckout}
        onRetry={() => void hold(phone, active.id)}
        onPaid={(order) => { closeCheckout(''); setPaid(order); }} />
    );
  } else if (queue !== null) {
    page = <WaitingRoom position={queue} onLeave={leaveQueue} />;
  } else {
    page = (
      <BookingPage catalog={catalog} selection={selection} busy={busy}
        onHold={() => (phone ? void hold(phone) : setAskLogin('hold'))} />
    );
  }

  return (
    <>
      <Header view={view} phone={phone} onGo={go} onLogin={() => setAskLogin('login')} onLogout={logout} />
      <main>
        {notice && <p className="notice toast" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice('')}>✕</button></p>}
        {active && view === 'tickets' && (
          <p className="notice">You have a checkout waiting for payment.<button onClick={() => go('book')}>Go to payment</button></p>
        )}
        {loadError && catalog && <p className="notice error" role="alert">{loadError}</p>}
        {page}
      </main>
      {askLogin && <Login onLogin={login} onCancel={() => setAskLogin(null)} />}
    </>
  );
}
