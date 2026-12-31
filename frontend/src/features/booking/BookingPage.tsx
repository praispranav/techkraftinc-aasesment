import type { Catalog } from '../../api/types';
import { eventDate, money, TIER_NAME } from '../../lib/format';
import { OrderSummary } from './OrderSummary';
import { RowMap } from './RowMap';
import { StandingStepper } from './StandingStepper';
import type { Selection } from './useSelection';

interface Props {
  catalog: Catalog;
  selection: Selection;
  busy: boolean;
  onHold: () => void;
}

export function BookingPage({ catalog, selection, busy, onHold }: Props) {
  const { rows, picked, ga, setStanding, addGa, gaLeft, gaPrice, standingAllowed, toggleRow } = selection;
  return (
    <>
      <section className="hero">
        <h1>{catalog.event.name}</h1>
        <p>{eventDate(catalog.event)} · {catalog.event.venue}</p>
        <ul className="tiers">
          {catalog.tiers.map((t) => (
            <li key={t.tier} className={t.tier.toLowerCase()}>
              <span>{TIER_NAME[t.tier]}</span>
              <strong>{money(t.priceCents)}</strong>
              <span>{t.available === 0 ? 'Sold out' : `${t.available} left`}</span>
            </li>
          ))}
        </ul>
      </section>
      <div className="book">
        <section className="card">
          <h2>Choose your row</h2>
          <p className="muted">Pick a VIP or Front Row row and we assign your seats, or add standing tickets below.</p>
          <RowMap rows={rows} seats={catalog.seats} tiers={catalog.tiers} chosen={picked} onToggle={toggleRow}
            ga={ga} gaLeft={gaLeft} onAddGa={addGa} />
          <div className="ga-picker">
            <div>
              <strong>General admission · {money(gaPrice)}</strong>
              <div className="small">Standing area, no seat number</div>
            </div>
            <StandingStepper value={ga} most={standingAllowed} onChange={setStanding} />
          </div>
        </section>
        <OrderSummary selection={selection} busy={busy} onHold={onHold} />
      </div>
    </>
  );
}
