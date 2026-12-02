/** Upcoming queue entries, including the repeat-all wrap, without duplicating the current track. */
export function upcomingTracks<T extends { id: string }>(queue: T[], index: number, depth: number, repeat: string): T[] {
  if (repeat === "one" || !queue[index] || depth <= 0) return [];
  const seen = new Set([queue[index]!.id]);
  const upcoming: T[] = [];
  const count = repeat === "all" ? queue.length - 1 : queue.length - index - 1;
  for (let step = 1; step <= count && upcoming.length < depth; step++) {
    const track = queue[(index + step) % queue.length]!;
    if (seen.has(track.id)) continue;
    seen.add(track.id);
    upcoming.push(track);
  }
  return upcoming;
}
