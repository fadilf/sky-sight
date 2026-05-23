const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** "just now" / "5m ago" / "3h ago" / "2d ago" / a date for older entries. */
export function formatRelativeTime(ts: number, now = Date.now()): string {
  const diff = now - ts;
  if (diff < MIN) return "just now";
  if (diff < HOUR) return `${Math.floor(diff / MIN)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  const days = Math.floor(diff / DAY);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}
