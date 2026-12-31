import type { Seat } from '../../api/types';

export interface Row {
  row: string;
  tier: Seat['tier'];
  priceCents: number;
  size: number;
  free: number;
  /** Most seats that are free side by side. */
  largest: number;
}

export function summariseRows(seats: Seat[]): Row[] {
  const rows = new Map<string, Row & { run: number }>();
  for (const seat of [...seats].sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number)) {
    const row = rows.get(seat.row) ?? {
      row: seat.row, tier: seat.tier, priceCents: seat.priceCents, size: 0, free: 0, largest: 0, run: 0,
    };
    row.size++;
    row.run = seat.status === 'available' ? row.run + 1 : 0;
    if (seat.status === 'available') row.free++;
    row.largest = Math.max(row.largest, row.run);
    rows.set(seat.row, row);
  }
  return [...rows.values()];
}
