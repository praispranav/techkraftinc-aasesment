import { useEffect, useRef, useState } from 'react';
import type { Catalog, Seat } from '../../api/types';
import { money, TIER_NAME } from '../../lib/format';
import type { Row } from './rows';
import { arc, point, position, RADIUS, VIEW } from './seatLayout';

interface Props {
  rows: Row[];
  seats: Seat[];
  tiers: Catalog['tiers'];
  chosen: Record<string, number>;
  onToggle: (row: Row) => void;
  ga: number;
  gaLeft: number;
  onAddGa: () => void;
}

/** On a phone, tapping a section's background scrolls to its larger row buttons. */
const isPhone = () => window.matchMedia('(max-width: 700px)').matches;
const showRows = (tier: string) => document.getElementById(`rows-${tier}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

const freeText = (row: Row) => (row.free ? `${row.free} of ${row.size} free` : 'Full');

/** Buyers choose a row. The dots only show how full it is; seats are assigned by the server. */
export function RowMap({ rows, seats, tiers, chosen, onToggle, ga, gaLeft, onAddGa }: Props) {
  const price = (tier: string) => money(tiers.find((t) => t.tier === tier)?.priceCents ?? 0);
  const [zoom, setZoom] = useState(1);
  const [hovered, setHovered] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const sizes = Object.fromEntries(rows.map((r) => [r.row, r.size]));
  const tip = rows.find((r) => r.row === hovered);

  // Keep the stage centred when zooming.
  useEffect(() => {
    const box = scroller.current;
    if (box) box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
  }, [zoom]);

  return (
    <div>
      <div className="map-tools">
        <ul className="legend">
          <li><i className="dot vip" />VIP {price('VIP')}</li>
          <li><i className="dot front" />Front Row {price('FRONT_ROW')}</li>
          <li><i className="dot selected" />Your row</li>
          <li><i className="dot held" />On hold</li>
          <li><i className="dot sold" />Booked</li>
        </ul>
        <div className="zoom">
          <button type="button" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(zoom - 0.5)}>−</button>
          <button type="button" aria-label="Zoom in" disabled={zoom >= 4} onClick={() => setZoom(zoom + 0.5)}>+</button>
        </div>
      </div>

      <div className="map-scroll" ref={scroller}>
        <div className="map" style={{ width: `${zoom * 100}%` }}>
          {/* The row buttons below give the same choice to keyboard and screen reader users. */}
          <svg viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.width} ${VIEW.height}`} aria-hidden="true">
            <path d={arc(424)} className={`band ga ${ga ? 'chosen' : ''} ${gaLeft ? '' : 'full'}`} onClick={onAddGa} />
            <path d={arc(311)} className="band front" onClick={() => isPhone() && showRows('FRONT_ROW')} />
            <path d={arc(161)} className="band vip" onClick={() => isPhone() && showRows('VIP')} />
            <circle r="80" className="stage" />
            <text y="6" className="stage-text">STAGE</text>
            <text y="-419" className="ga-text" onClick={onAddGa}>
              {!gaLeft ? 'STANDING · SOLD OUT' : ga ? `STANDING · ${ga} SELECTED` : 'TAP FOR STANDING · GA'}
            </text>
            <text y="260" className="backstage">BACKSTAGE</text>

            {seats.map((seat) => {
              const { x, y } = position(seat, sizes[seat.row]);
              return (
                <g key={seat.id} transform={`translate(${x} ${y})`}
                  className={`seat ${seat.tier === 'VIP' ? 'vip' : 'front'} ${seat.status}`}>
                  <circle r="8.5" />
                </g>
              );
            })}

            {rows.map((row) => (
              <g key={row.row} data-row={row.row}>
                <path d={arc(RADIUS[row.row])}
                  className={`row-hit ${chosen[row.row] ? 'chosen' : ''} ${row.free ? '' : 'full'}`}
                  onClick={() => onToggle(row)}
                  onMouseEnter={() => setHovered(row.row)} onMouseLeave={() => setHovered(null)} />
                <text className="row-letter" {...point(RADIUS[row.row], 130)} dy="5">{row.row}</text>
              </g>
            ))}
          </svg>

          {tip && (
            <div className="tooltip" role="tooltip"
              style={{ left: '50%', top: `${((-RADIUS[tip.row] - VIEW.y) / VIEW.height) * 100}%` }}>
              <strong>Row {tip.row} · {money(tip.priceCents)}</strong>
              <span>{TIER_NAME[tip.tier]} · {freeText(tip)}</span>
              {tip.free > 0 && <span>Up to {tip.largest} side by side</span>}
            </div>
          )}
        </div>
      </div>

      <p className="muted small phone-only">Tap a row on the map or pick it here. Tap it again to remove it.</p>

      {(['VIP', 'FRONT_ROW'] as const).map((tier) => (
        <div key={tier} id={`rows-${tier}`} className="row-picker" role="group" aria-label={`${TIER_NAME[tier]} rows`}>
          <strong>{TIER_NAME[tier]}</strong>
          {rows.filter((r) => r.tier === tier).map((row) => (
            <button key={row.row} type="button" aria-pressed={Boolean(chosen[row.row])}
              disabled={row.free === 0 && !chosen[row.row]} onClick={() => onToggle(row)}>
              <span>Row {row.row}{chosen[row.row] ? ` · ${chosen[row.row]}` : ''}</span>
              <span className="small">{row.free ? `${row.free} free` : 'Full'}</span>
              <span className="small phone-only">{row.largest < row.free ? `up to ${row.largest} together` : ''}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
