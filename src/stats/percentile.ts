/**
 * Pure: the nearest-rank percentile of a list sorted ascending. `p` is 0 to 100. The result is
 * always one of the values, never an interpolation. Null for an empty list.
 */
export function percentile(sortedAscending: readonly number[], p: number): number | null {
  const n = sortedAscending.length;
  if (n === 0) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * n));
  return sortedAscending[Math.min(rank, n) - 1]!;
}
