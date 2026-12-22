export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// Words (plurals, greetings, totals) live in the language files under src/i18n.

export const cn = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

/** Reject the short tail so every index has exactly the same probability. */
function uniformIndex(n: number) {
  const word = new Uint32Array(1);
  const bound = 0x100000000 - 0x100000000 % n;
  do { crypto.getRandomValues(word); } while (word[0] >= bound);
  return word[0] % n;
}

export function shuffled<T>(items: T[]): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = uniformIndex(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
