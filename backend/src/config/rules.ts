/** How many times one user may hold the same seat without buying it. */
export const MAX_HOLDS_PER_SEAT = 2;
/** Numbered seats and standing tickets are limited separately. */
export const MAX_SEATS_PER_ORDER = 10;
export const MAX_STANDING_PER_ORDER = 20;
/** The most seats side by side in one row. The rest of a larger group is seated in another row. */
export const MAX_TOGETHER = 5;

export const EVENT = {
  name: 'SOLARIS: Live',
  startsAt: '2027-10-16T20:00:00-05:00',
  timeZone: 'America/Chicago',
  venue: 'The Sphere Rotunda, Chicago',
  currency: 'USD',
};
