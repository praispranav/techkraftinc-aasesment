export type Tier = 'VIP' | 'FRONT_ROW' | 'GA';

export interface TierSummary {
  tier: Tier;
  priceCents: number;
  total: number;
  available: number;
}

export interface SeatAvailability {
  id: number;
  tier: Tier;
  row: string | null;
  number: number;
  label: string;
  priceCents: number;
  status: 'available' | 'held' | 'yours' | 'sold';
}

export interface Availability {
  tiers: TierSummary[];
  seats: SeatAvailability[];
}
