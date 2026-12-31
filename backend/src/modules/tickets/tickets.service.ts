import { config } from '../../config/env.js';
import { EVENT, MAX_SEATS_PER_ORDER, MAX_STANDING_PER_ORDER } from '../../config/rules.js';
import * as ticketsRepo from './tickets.repo.js';

export async function getCatalogAvailability(userId: string | null) {
  const availability = await ticketsRepo.getAvailability(userId);
  return {
    event: EVENT,
    maxSeats: MAX_SEATS_PER_ORDER,
    maxStanding: MAX_STANDING_PER_ORDER,
    holdSeconds: config.holdSeconds,
    ...availability,
  };
}
