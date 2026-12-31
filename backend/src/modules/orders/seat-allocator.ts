export interface FreeSeat {
  id: number;
  number: number;
}

/** Splits seats, sorted by number, into runs of neighbours. */
export function groups(seats: FreeSeat[]): FreeSeat[][] {
  const runs: FreeSeat[][] = [];
  for (const seat of seats) {
    const run = runs.at(-1);
    if (run && run[run.length - 1].number + 1 === seat.number) run.push(seat);
    else runs.push([seat]);
  }
  return runs;
}

/**
 * Chooses seats in one row. A group takes the start of the smallest side-by-side block that fits it,
 * which leaves larger blocks free for later groups. Without one, and only if the buyer allows it,
 * the seats are split into as few groups as possible.
 */
export function pickSeats(free: FreeSeat[], quantity: number, together: boolean): FreeSeat[] | null {
  const runs = groups(free);
  const [fit] = runs.filter((run) => run.length >= quantity).sort((a, b) => a.length - b.length);
  if (fit) return fit.slice(0, quantity);
  if (together || free.length < quantity) return null;
  return runs.sort((a, b) => b.length - a.length).flat().slice(0, quantity);
}

/**
 * Suggests seats without reserving them. Buyers are spread over the row, so that people paying at
 * the same time rarely want the same seats. Blocks are aligned to the group size to limit gaps.
 */
export function proposeSeats(free: FreeSeat[], quantity: number, together: boolean): FreeSeat[] | null {
  const blocks = groups(free).flatMap((run) =>
    Array.from({ length: Math.floor(run.length / quantity) }, (_, i) =>
      run.slice(i * quantity, (i + 1) * quantity),
    ),
  );
  if (blocks.length === 0) return pickSeats(free, quantity, together);
  return blocks[Math.floor(Math.random() * blocks.length)];
}
