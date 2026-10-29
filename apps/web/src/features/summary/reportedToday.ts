// One off-lead report per park per day, kept on the phone (decision 67). Reports carry no install
// id, so the Worker can't tell a second report from the same walker; the app stops it instead.
// Only today's entries are kept (older ones are dropped on every read and write), and the key
// starts with `offlead.`, so "Delete all data" removes it with the app's other keys.

export const REPORTED_KEY = 'offlead.reportedToday';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The phone's own date, `YYYY-MM-DD`: "today" is the walker's day, not UTC's. */
export function localDate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Park ids reported today. A missing, unreadable or old record is an empty one. */
function readToday(today: string, store: Storage | null): string[] {
  try {
    const raw: unknown = JSON.parse(store?.getItem(REPORTED_KEY) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return [];
    const { date, parks } = raw as { date?: unknown; parks?: unknown };
    if (date !== today || !Array.isArray(parks)) return [];
    return parks.filter((p): p is string => typeof p === 'string');
  } catch {
    return [];
  }
}

/** True when this park has already been reported today on this phone. */
export function reportedToday(parkId: string, now: Date = new Date()): boolean {
  return readToday(localDate(now), storage()).includes(parkId);
}

/** Records a report (sent, or refused as a duplicate). Earlier days are dropped. */
export function markReported(parkId: string, now: Date = new Date()): void {
  const store = storage();
  const today = localDate(now);
  const parks = readToday(today, store);
  if (!parks.includes(parkId)) parks.push(parkId);
  try {
    store?.setItem(REPORTED_KEY, JSON.stringify({ date: today, parks }));
  } catch {
    // Blocked storage (private mode): this session can still report once more; nothing breaks.
  }
}
