import { useEffect, useRef, useState } from 'react';
import { money, TIER_NAME, type Seat } from './api';

// The map is a fan around the stage, open at the bottom for backstage.
const RADIUS = { A: 100, B: 135, C: 200, D: 250 } as const;
const SEATS_IN_ROW = { A: 12, B: 18, C: 30, D: 40 } as const;
const VIEW = { x: -350, y: -350, width: 700, height: 620 };

/** Position on the map; angles run clockwise from the right-hand side. */
const point = (radius: number, angle: number) => ({
  x: radius * Math.cos((angle * Math.PI) / 180),
  y: radius * Math.sin((angle * Math.PI) / 180),
});
const arc = (radius: number) => {
  const from = point(radius, 135);
  const to = point(radius, 45);
  return `M ${from.x} ${from.y} A ${radius} ${radius} 0 1 1 ${to.x} ${to.y}`;
};
const position = (seat: Seat) =>
  point(RADIUS[seat.row], 137 + ((seat.number - 1) / (SEATS_IN_ROW[seat.row] - 1)) * 266);

type State = 'available' | 'selected' | 'held' | 'sold' | 'yours';
const STATE_TEXT: Record<State, string> = {
  available: 'Available',
  selected: 'Selected',
  held: 'On hold by someone else',
  sold: 'Sold',
  yours: 'Held for you',
};

interface Props {
  seats: Seat[];
  selected: Set<number>;
  onToggle: (seat: Seat) => void;
}

export function SeatMap({ seats, selected, onToggle }: Props) {
  const [zoom, setZoom] = useState(() => (window.innerWidth < 700 ? 2 : 1));
  const [hovered, setHovered] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // Keep the stage centred when zooming.
  useEffect(() => {
    const box = scroller.current;
    if (box) box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
  }, [zoom]);

  const stateOf = (seat: Seat): State => (selected.has(seat.id) ? 'selected' : seat.status);
  const tip = seats.find((s) => s.id === hovered);
  const tipAt = tip && position(tip);

  return (
    <div>
      <div className="map-tools">
        <ul className="legend">
          <li><i className="dot vip" />VIP $100</li>
          <li><i className="dot front" />Front Row $50</li>
          <li><i className="dot selected">✓</i>Selected</li>
          <li><i className="dot held" />On hold</li>
          <li><i className="dot sold">✕</i>Sold</li>
        </ul>
        <div className="zoom">
          <button type="button" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(zoom - 0.5)}>−</button>
          <button type="button" aria-label="Zoom in" disabled={zoom >= 2.5} onClick={() => setZoom(zoom + 0.5)}>+</button>
        </div>
      </div>

      <div className="map-scroll" ref={scroller}>
        <div className="map" style={{ width: `${zoom * 100}%` }}>
          <svg viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.width} ${VIEW.height}`} aria-label="Seat map. Choose VIP or Front Row seats.">
            <path d={arc(315)} className="band ga" />
            <path d={arc(225)} className="band front" />
            <path d={arc(117)} className="band vip" />
            <circle r="66" className="stage" />
            <text y="6" className="stage-text">STAGE</text>
            <text y="-310" className="ga-text">GENERAL ADMISSION · STANDING</text>
            <text y="200" className="backstage">BACKSTAGE</text>

            {seats.map((seat) => {
              const { x, y } = position(seat);
              const state = stateOf(seat);
              const usable = state === 'available' || state === 'selected';
              return (
                <g key={seat.id} transform={`translate(${x} ${y})`}
                  className={`seat ${seat.tier === 'VIP' ? 'vip' : 'front'} ${state}`}
                  role="button" tabIndex={0} aria-pressed={state === 'selected'} aria-disabled={!usable}
                  aria-label={`${seat.label}, ${money(seat.priceCents)}, ${STATE_TEXT[state]}`}
                  onClick={() => onToggle(seat)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(seat); }
                  }}
                  onMouseEnter={() => setHovered(seat.id)} onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(seat.id)} onBlur={() => setHovered(null)}>
                  <circle r="12" />
                  {state === 'selected' && <path d="M-5 0l3.5 4 6.5-8" />}
                  {state === 'sold' && <path d="M-4 -4l8 8M4 -4l-8 8" />}
                </g>
              );
            })}
          </svg>

          {tip && tipAt && (
            <div className="tooltip" role="tooltip"
              style={{
                left: `${Math.min(85, Math.max(15, ((tipAt.x - VIEW.x) / VIEW.width) * 100))}%`,
                top: `${((tipAt.y - VIEW.y) / VIEW.height) * 100}%`,
              }}>
              <strong>{tip.label} · {money(tip.priceCents)}</strong>
              <span>{TIER_NAME[tip.tier]} · Row {tip.row} · Seat {tip.number}</span>
              <span>{STATE_TEXT[stateOf(tip)]}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
