const shownDays = new Map<string, string>();
const storageKey = (accountId: string) =>
  `stellatalk:daily-announcement:${encodeURIComponent(accountId)}`;

export function announcementDay(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function hasShownDailyAnnouncement(
  accountId: string,
  day: string,
): boolean {
  if (shownDays.get(accountId) === day) return true;
  try {
    return localStorage.getItem(storageKey(accountId)) === day;
  } catch {
    return false;
  }
}

export function rememberDailyAnnouncement(
  accountId: string,
  day: string,
): void {
  shownDays.set(accountId, day);
  try {
    localStorage.setItem(storageKey(accountId), day);
  } catch {
    // Keep the once-per-day rule during this session when storage is unavailable.
  }
}
