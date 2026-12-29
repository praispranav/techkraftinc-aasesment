import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, money, type Catalog, type Order, type Seat, type Tier } from './api';
import { Checkout, OrderLines } from './Checkout';
import { Login } from './Login';
import { SeatMap } from './SeatMap';

type View = 'book' | 'tickets';

export function App() {
  const [phone, setPhone] = useState(() => localStorage.getItem('phone'));
  const [askLogin, setAskLogin] = useState<'hold' | 'login' | null>(null);
  const [view, setView] = useState<View>('book');
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [active, setActive] = useState<Order | null>(null);
  const [confirmed, setConfirmed] = useState<Order[]>([]);
  const [paid, setPaid] = useState<Order | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [ga, setGa] = useState(0);
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);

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
        // Keep the same object while checking out so the countdown is not reset on every poll.
        if (old && orders.active?.id === old.id) return old;
        if (orders.active) return orders.active;
        // A lapsed hold stays on screen so checkout can say that time ran out.
        return old && !orders.confirmed.some((o) => o.id === old.id) ? old : null;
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
    const timer = setInterval(() => document.visibilityState === 'visible' && void refresh(), 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  // Drop any selected seat that someone else got first, and say so.
  useEffect(() => {
    if (!catalog) return;
    const gone = catalog.seats.filter((s) => selected.has(s.id) && s.status !== 'available');
    if (gone.length === 0) return;
    setSelected(new Set([...selected].filter((id) => !gone.some((s) => s.id === id))));
    setNotice(`${gone.map((s) => s.label).join(', ')} just became unavailable, so we removed it from your selection.`);
  }, [catalog, selected]);

  const tier = (name: Tier) => catalog?.tiers.find((t) => t.tier === name);
  const gaLeft = tier('GA')?.available ?? 0;
  const gaPrice = tier('GA')?.priceCents ?? 0;
  const chosen = catalog?.seats.filter((s) => selected.has(s.id)) ?? [];
  const count = chosen.length + ga;
  const total = chosen.reduce((sum, s) => sum + s.priceCents, 0) + ga * gaPrice;
  const max = catalog?.maxPerOrder ?? 10;

  function toggle(seat: Seat) {
    setNotice('');
    const next = new Set(selected);
    if (next.has(seat.id)) next.delete(seat.id);
    else if (seat.status === 'sold') return setNotice(`${seat.label} is already sold.`);
    else if (seat.status !== 'available') return setNotice(`${seat.label} is on hold right now. It may free up in a few minutes.`);
    else if (count >= max) return setNotice(`You can buy up to ${max} tickets per order.`);
    else next.add(seat.id);
    setSelected(next);
  }

  async function hold(as: string) {
    setBusy(true);
    setNotice('');
    try {
      const order = await api.hold(as, [...selected], ga);
      version.current++;
      setActive(order);
      setSelected(new Set());
      setGa(0);
      window.scrollTo(0, 0);
    } catch (e) {
      const problem = e as ApiError;
      setNotice(problem.message);
      if (problem.code === 'NOT_ENOUGH_GA') setGa(0);
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  function login(value: string) {
    version.current++;
    localStorage.setItem('phone', value);
    setPhone(value);
    const reason = askLogin;
    setAskLogin(null);
    if (reason === 'hold') void hold(value);
  }

  function logout() {
    version.current++;
    localStorage.removeItem('phone');
    setPhone(null);
    setActive(null);
    setConfirmed([]);
    setPaid(null);
    setView('book');
  }

  function go(next: View) {
    setPaid(null);
    setNotice('');
    setView(next);
  }

  const date = catalog && new Intl.DateTimeFormat('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago', timeZoneName: 'short',
  }).format(new Date(catalog.event.startsAt));

  let page;
  if (!catalog) {
    page = <section className="card narrow"><p>{loadError || 'Loading tickets…'}</p></section>;
  } else if (paid) {
    page = (
      <section className="card narrow">
        <p className="success-mark" aria-hidden="true">✓</p>
        <h1>You're going to SOLARIS</h1>
        <p className="muted">Booking {paid.id.slice(0, 8).toUpperCase()} · {date}</p>
        <OrderLines order={paid} />
        <button className="primary" onClick={() => go('tickets')}>View my tickets</button>
        <button className="secondary" onClick={() => go('book')}>Book more</button>
      </section>
    );
  } else if (view === 'tickets') {
    page = (
      <section className="narrow stack">
        <h1>My tickets</h1>
        {confirmed.length === 0 && (
          <div className="card"><p>You have no tickets yet.</p><button className="primary" onClick={() => go('book')}>Find tickets</button></div>
        )}
        {confirmed.map((order) => (
          <article className="card" key={order.id}>
            <h2>{catalog.event.name}</h2>
            <p className="muted">{date} · {catalog.event.venue}</p>
            <p className="muted">Booking {order.id.slice(0, 8).toUpperCase()}</p>
            <OrderLines order={order} />
          </article>
        ))}
      </section>
    );
  } else if (active && phone) {
    page = (
      <Checkout key={active.id} phone={phone} order={active}
        onPaid={(order) => { version.current++; setActive(null); setPaid(order); void refresh(); }}
        onClosed={(message) => { version.current++; setActive(null); setNotice(message); void refresh(); }} />
    );
  } else {
    page = (
      <>
        <section className="hero">
          <h1>{catalog.event.name}</h1>
          <p>{date} · {catalog.event.venue}</p>
          <ul className="tiers">
            {catalog.tiers.map((t) => (
              <li key={t.tier} className={t.tier.toLowerCase()}>
                <span>{t.tier === 'GA' ? 'General admission' : t.tier === 'VIP' ? 'VIP' : 'Front Row'}</span>
                <strong>{money(t.priceCents)}</strong>
                <span>{t.available === 0 ? 'Sold out' : `${t.available} left`}</span>
              </li>
            ))}
          </ul>
        </section>
        <div className="book">
          <section className="card">
            <h2>Choose your seats</h2>
            <p className="muted">Pick VIP or Front Row seats on the map, or add standing tickets below.</p>
            <SeatMap seats={catalog.seats} selected={selected} onToggle={toggle} />
            <div className="ga-picker">
              <div>
                <strong>General admission · {money(gaPrice)}</strong>
                <div className="small">Standing area, no seat number</div>
              </div>
              <div className="stepper">
                <button type="button" aria-label="Remove one standing ticket" disabled={ga === 0} onClick={() => setGa(ga - 1)}>−</button>
                <output aria-label="Standing tickets">{ga}</output>
                <button type="button" aria-label="Add one standing ticket" disabled={count >= max || ga >= gaLeft}
                  onClick={() => { setGa(ga + 1); setNotice(''); }}>+</button>
              </div>
            </div>
          </section>
          <aside className="card summary" id="summary">
            <h2>Your tickets</h2>
            {count === 0 && <p className="muted">Nothing selected yet. You can buy up to {max} tickets.</p>}
            <ul className="lines">
              {chosen.map((seat) => (
                <li key={seat.id}>
                  <span>{seat.label}</span>
                  <span>
                    <span className="mono">{money(seat.priceCents)}</span>
                    <button className="remove" aria-label={`Remove ${seat.label}`} onClick={() => toggle(seat)}>✕</button>
                  </span>
                </li>
              ))}
              {ga > 0 && (
                <li>
                  <span>{ga} × General admission</span>
                  <span>
                    <span className="mono">{money(ga * gaPrice)}</span>
                    <button className="remove" aria-label="Remove standing tickets" onClick={() => setGa(0)}>✕</button>
                  </span>
                </li>
              )}
            </ul>
            <div className="checkout-bar">
              <div><span className="muted small">{count} of {max} · Total (USD)</span><strong className="mono big">{money(total)}</strong></div>
              <button className="primary" disabled={count === 0 || busy}
                onClick={() => (phone ? void hold(phone) : setAskLogin('hold'))}>
                {busy ? 'Holding…' : 'Hold and pay'}
              </button>
            </div>
            <p className="muted small">We hold your tickets for 5 minutes while you pay.</p>
          </aside>
        </div>
      </>
    );
  }

  return (
    <>
      <header className="top">
        <button className="brand" onClick={() => go('book')}>RoundStage</button>
        <nav>
          <button aria-current={view === 'book' ? 'page' : undefined} onClick={() => go('book')}>Tickets</button>
          {phone ? (
            <>
              <button aria-current={view === 'tickets' ? 'page' : undefined} onClick={() => go('tickets')}>My tickets</button>
              <button onClick={logout} title={phone}>Log out</button>
            </>
          ) : (
            <button onClick={() => setAskLogin('login')}>Log in</button>
          )}
        </nav>
      </header>
      <main>
        {notice && <p className="notice toast" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice('')}>✕</button></p>}
        {loadError && catalog && <p className="notice error" role="alert">{loadError}</p>}
        {page}
      </main>
      {askLogin && <Login onLogin={login} onCancel={() => setAskLogin(null)} />}
    </>
  );
}
