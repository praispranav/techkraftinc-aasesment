import { useEffect, useMemo, useState } from 'react';
import type { Catalog } from '../../api/types';
import { summariseRows, type Row } from './rows';

/** Side by side per row; the server seats any extra in another row. */
export const MAX_TOGETHER = 5;

/** What the buyer has picked but not yet held: a number of seats per row, and standing tickets. */
export function useSelection(catalog: Catalog | null, notify: (message: string) => void) {
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [together, setTogether] = useState<boolean | null>(null);
  const [ga, setGa] = useState(0);

  const rows = useMemo(() => summariseRows(catalog?.seats ?? []), [catalog]);
  const gaTier = catalog?.tiers.find((t) => t.tier === 'GA');
  const gaLeft = gaTier?.available ?? 0;
  const gaPrice = gaTier?.priceCents ?? 0;
  const chosen = rows.filter((r) => picked[r.row]).map((r) => ({ ...r, quantity: picked[r.row] }));
  const count = chosen.reduce((sum, r) => sum + r.quantity, ga);
  const total = chosen.reduce((sum, r) => sum + r.quantity * r.priceCents, ga * gaPrice);
  // Numbered seats and standing tickets are limited separately.
  const max = catalog?.maxSeats ?? 10;
  const seats = count - ga;
  const maxStanding = catalog?.maxStanding ?? 20;
  const standingAllowed = Math.min(gaLeft, maxStanding);
  const standingLimit = gaLeft < maxStanding
    ? (gaLeft ? `Only ${gaLeft} standing tickets are left.` : 'Standing tickets are sold out.')
    : `You can buy up to ${maxStanding} standing tickets per order.`;
  // Sitting together only matters when a row has two or more, and then the buyer has to say.
  const needsAnswer = chosen.some((r) => r.quantity > 1);
  const tooManyTogether = chosen.some((r) => r.quantity > MAX_TOGETHER);
  // Chosen rows that cannot seat the group side by side, each with the nearest row that can.
  const tooSmall = (together ? chosen : [])
    .filter((r) => r.quantity > 1 && r.largest < Math.min(r.quantity, MAX_TOGETHER))
    .map((r) => {
      const block = Math.min(r.quantity, MAX_TOGETHER);
      const away = (other: Row) => Math.abs(other.row.charCodeAt(0) - r.row.charCodeAt(0));
      const better = rows
        .filter((other) => other.tier === r.tier && !picked[other.row] && other.largest >= block)
        .sort((a, b) => away(a) - away(b))[0];
      return { row: r.row, tier: r.tier, block, largest: r.largest, better: better?.row };
    });
  const ready = count > 0 && (!needsAnswer || together !== null) && tooSmall.length === 0;

  // Lower anything that others have bought in the meantime, and say so.
  useEffect(() => {
    if (!catalog) return;
    const short = rows.filter((r) => (picked[r.row] ?? 0) > r.free);
    if (short.length > 0) {
      const next = { ...picked };
      for (const r of short) {
        if (r.free) next[r.row] = r.free;
        else delete next[r.row];
      }
      setPicked(next);
      notify(`Row ${short.map((r) => r.row).join(', ')} has fewer seats left now, so we updated your selection.`);
    }
    if (ga > gaLeft) {
      setGa(gaLeft);
      notify(gaLeft ? `Only ${gaLeft} standing tickets are left, so we lowered your number.` : 'Standing tickets just sold out.');
    }
  }, [catalog, rows, picked, ga, gaLeft, notify]);

  function setQuantity(row: string, quantity: number) {
    notify('');
    const next = { ...picked };
    if (quantity > 0) next[row] = quantity;
    else delete next[row];
    setPicked(next);
  }

  function moveRow(from: string, to: string) {
    const { [from]: quantity, ...rest } = picked;
    notify('');
    setPicked({ ...rest, [to]: quantity });
  }

  function toggleRow(row: Row) {
    if (picked[row.row]) return setQuantity(row.row, 0);
    if (row.free === 0) return notify(`Row ${row.row} is full.`);
    if (seats >= max) return notify(`You can buy up to ${max} seats per order.`);
    setQuantity(row.row, 1);
  }

  function addGa() {
    if (ga >= standingAllowed) return notify(standingLimit);
    notify('');
    setGa(ga + 1);
  }

  /** Sets the number of standing tickets, kept within what is left. */
  function setStanding(quantity: number) {
    notify(quantity > standingAllowed ? standingLimit : '');
    setGa(Math.max(0, Math.min(Math.floor(quantity) || 0, standingAllowed)));
  }

  const request = () => ({
    rows: chosen.map((r) => ({ row: r.row, quantity: r.quantity })),
    together: together ?? true,
    gaQuantity: ga,
  });

  const clear = () => {
    setPicked({});
    setTogether(null);
    setGa(0);
  };

  return {
    rows, picked, together, tooManyTogether, setTogether, ga, setGa, addGa, gaLeft, gaPrice, chosen,
    count, seats, total, max, standingAllowed, maxStanding, setStanding, needsAnswer, ready, tooSmall, moveRow, setQuantity, toggleRow, request, clear,
  };
}

export type Selection = ReturnType<typeof useSelection>;
