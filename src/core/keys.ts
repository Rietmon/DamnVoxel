/** The key in force at a frame: the latest at or before it, else the earliest. */
export function keyAt<T>(keys: ReadonlyMap<number, T>, frame: number): T | undefined {
  let best: number | null = null;
  let first: number | null = null;
  for (const f of keys.keys()) {
    if (first === null || f < first) first = f;
    if (f <= frame && (best === null || f > best)) best = f;
  }
  const at = best ?? first;
  return at === null ? undefined : keys.get(at);
}
