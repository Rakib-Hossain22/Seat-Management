// The "no lonely seat" rule. A row is a list of seats in order, with a wall at both ends.
export type RowSeat = { id: string; taken: boolean };

/** Free seats that have a taken seat (or a wall) on both sides. */
function lonelySeats(row: RowSeat[]): string[] {
  const blocked = (i: number) => row[i]?.taken ?? true; // no seat there = wall
  return row.filter((seat, i) => !seat.taken && blocked(i - 1) && blocked(i + 1)).map((s) => s.id);
}

/** Seats that become lonely because of this selection. Seats that were lonely before do not count. */
export function newLonelySeats(row: RowSeat[], selected: Set<string>): string[] {
  const before = new Set(lonelySeats(row));
  const after = row.map((s) => ({ id: s.id, taken: s.taken || selected.has(s.id) }));
  return lonelySeats(after).filter((id) => !before.has(id));
}

/**
 * Decision D2: true when at least one free seat in the event can be booked alone under the plain rule.
 * When it is false, a single-seat customer has no legal choice left, so the rule is lifted for them.
 */
export function singleSeatPossible(rows: RowSeat[][]): boolean {
  return rows.some((row) => row.some((s) => !s.taken && newLonelySeats(row, new Set([s.id])).length === 0));
}
