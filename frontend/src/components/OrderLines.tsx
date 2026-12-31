import type { Order, Tier } from '../api/types';
import { money, TIER_NAME } from '../lib/format';

interface Line {
  tier: Tier;
  row: string;
  seats: number[];
  count: number;
  priceCents: number;
}

/** One line per row, plus one for standing, rather than one per ticket. */
function group(items: Order['items']): Line[] {
  const lines = new Map<string, Line>();
  for (const item of items) {
    const [, row = '', seat] = item.tier === 'GA' ? [] : item.label.match(/([A-Z])(\d+)$/) ?? [];
    const key = `${item.tier}${row}`;
    const line = lines.get(key) ?? { tier: item.tier, row, seats: [], count: 0, priceCents: 0 };
    if (seat) line.seats.push(Number(seat));
    // Unreserved standing tickets arrive as a single item that names how many.
    line.count += item.ticketId === -1 ? Number(item.label.split('× ')[1]) : 1;
    line.priceCents += item.priceCents;
    lines.set(key, line);
  }
  return [...lines.values()];
}

const title = (line: Line) =>
  line.tier === 'GA' ? `${TIER_NAME.GA} × ${line.count}` : `${TIER_NAME[line.tier]} · row ${line.row} × ${line.count}`;

const detail = (line: Line) =>
  line.tier === 'GA'
    ? 'Standing, no seat number'
    : `Seat${line.count > 1 ? 's' : ''} ${line.seats.sort((a, b) => a - b).join(', ')}`;

export function OrderLines({ order }: { order: Order }) {
  return (
    <ul className="lines">
      {group(order.items).map((line) => (
        <li key={`${line.tier}${line.row}`}>
          <span>
            <strong>{title(line)}</strong>
            <span className="muted small line-detail">{detail(line)}</span>
          </span>
          <span className="mono">{money(line.priceCents)}</span>
        </li>
      ))}
      <li className="total"><span>Total (USD)</span><span className="mono">{money(order.totalCents)}</span></li>
    </ul>
  );
}
