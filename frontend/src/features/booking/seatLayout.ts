import type { Seat } from '../../api/types';

// The map is a fan around the stage, open at the bottom for backstage.
// Rows A-E are VIP and F-L are Front Row.
export const RADIUS: Record<string, number> = {
  A: 115, B: 138, C: 161, D: 184, E: 207, F: 245, G: 267, H: 289, I: 311, J: 333, K: 355, L: 377,
};
export const VIEW = { x: -460, y: -460, width: 920, height: 800 };

/** Position on the map; angles run clockwise from the right-hand side. */
export const point = (radius: number, angle: number) => ({
  x: radius * Math.cos((angle * Math.PI) / 180),
  y: radius * Math.sin((angle * Math.PI) / 180),
});
export const arc = (radius: number) => {
  const from = point(radius, 135);
  const to = point(radius, 45);
  return `M ${from.x} ${from.y} A ${radius} ${radius} 0 1 1 ${to.x} ${to.y}`;
};
export const position = (seat: Seat, size: number) =>
  point(RADIUS[seat.row], 137 + ((seat.number - 1) / (size - 1)) * 266);
