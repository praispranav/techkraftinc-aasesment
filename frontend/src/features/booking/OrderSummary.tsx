import { money, TIER_NAME } from '../../lib/format';
import { StandingStepper } from './StandingStepper';
import { MAX_TOGETHER, type Selection } from './useSelection';

interface Props {
  selection: Selection;
  busy: boolean;
  onHold: () => void;
}

export function OrderSummary({ selection, busy, onHold }: Props) {
  const { chosen, ga, setGa, setStanding, standingAllowed, maxStanding, gaPrice, count, seats, total, max, needsAnswer, ready, tooManyTogether, together, setTogether, setQuantity, tooSmall, moveRow } = selection;
  return (
    <aside className="card summary">
      <h2>Your tickets</h2>
      {count === 0 && <p className="muted">Nothing selected yet. You can buy up to {max} seats and {maxStanding} standing tickets.</p>}
      <ul className="lines">
        {chosen.map((r) => (
          <li key={r.row}>
            <span>{TIER_NAME[r.tier]} row {r.row}</span>
            <span className="stepper">
              <button type="button" aria-label={`One seat fewer in row ${r.row}`} onClick={() => setQuantity(r.row, r.quantity - 1)}>−</button>
              <output aria-label={`Seats in row ${r.row}`}>{r.quantity}</output>
              <button type="button" aria-label={`One more seat in row ${r.row}`} disabled={seats >= max || r.quantity >= r.free}
                onClick={() => setQuantity(r.row, r.quantity + 1)}>+</button>
              <span className="mono">{money(r.quantity * r.priceCents)}</span>
              <button type="button" className="remove" aria-label={`Remove row ${r.row}`} onClick={() => setQuantity(r.row, 0)}>✕</button>
            </span>
          </li>
        ))}
        {ga > 0 && (
          <li>
            <span>General admission</span>
            <span className="stepper">
              <StandingStepper value={ga} most={standingAllowed} onChange={setStanding} />
              <span className="mono">{money(ga * gaPrice)}</span>
              <button className="remove" aria-label="Remove standing tickets" onClick={() => setGa(0)}>✕</button>
            </span>
          </li>
        )}
      </ul>
      {needsAnswer && (
        <fieldset className="together">
          <legend>Must your seats be together?</legend>
          <label><input type="radio" name="together" checked={together === true} onChange={() => setTogether(true)} />Yes, side by side</label>
          <label><input type="radio" name="together" checked={together === false} onChange={() => setTogether(false)} />No, they can be split within the row</label>
          {tooManyTogether && (
            <p className="muted small">
              Up to {MAX_TOGETHER} sit side by side in your row. If you choose this, the rest go to the nearest row with room.
            </p>
          )}
        </fieldset>
      )}
      {tooSmall.map((t) => (
        <p key={t.row} className="notice" role="status">
          Row {t.row} has {t.largest < 2 ? 'no' : `only ${t.largest}`} seats side by side.{' '}
          {t.better ? (
            <>
              Row {t.better} has {t.block}.
              <button type="button" onClick={() => moveRow(t.row, t.better!)}>Use row {t.better}</button>
            </>
          ) : (
            `No other ${TIER_NAME[t.tier]} row has ${t.block}. Allow split seats or choose fewer.`
          )}
        </p>
      ))}
      <div className="checkout-bar">
        <div><span className="muted small">{count} ticket{count === 1 ? '' : 's'} · Total (USD)</span><strong className="mono big">{money(total)}</strong></div>
        <button className="primary" disabled={!ready || busy} onClick={onHold}>
          {busy ? 'Checking…' : needsAnswer && together === null ? 'Choose seating' : tooSmall.length ? 'Change seating' : 'Continue to pay'}
        </button>
      </div>
    </aside>
  );
}
