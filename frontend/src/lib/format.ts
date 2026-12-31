import type { Catalog, Tier } from '../api/types';

export const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
export const TIER_NAME: Record<Tier, string> = { VIP: 'VIP', FRONT_ROW: 'Front Row', GA: 'General admission' };

/** The show time in the venue's own time zone, with the zone shown for people travelling to it. */
export const eventDate = ({ startsAt, timeZone }: Catalog['event']) =>
  new Intl.DateTimeFormat('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZone, timeZoneName: 'short',
  }).format(new Date(startsAt));
