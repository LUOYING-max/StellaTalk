import { reactive } from "vue";
import { authState, authenticatedAccountRequest } from "../auth/session";

export interface Announcement {
  id: string;
  title: string;
  content: string;
  level: "info" | "important";
  actionLabel: string | null;
  actionUrl: string | null;
  publishedAt: string;
  publicationVersion?: number;
  readAt: string | null;
  dailyReminder?: boolean;
  sponsorship?: boolean;
}

export interface AnnouncementPage {
  items: Announcement[];
  total: number;
  page: number;
  size: number;
  totalPages: number;
  unreadCount: number;
  dailyAnnouncement?: Announcement | null;
}

export const announcementState = reactive({
  accountId: "",
  items: [] as Announcement[],
  dailyAnnouncement: null as Announcement | null,
  unreadCount: 0,
  total: 0,
  page: 0,
  totalPages: 0,
  loading: false,
  ready: false,
  error: "",
});

let epoch = 0;
let listRequest: AbortController | undefined;
const readRequests = new Map<string, Promise<void>>();

export function resetAnnouncements(accountId = "") {
  epoch += 1;
  listRequest?.abort();
  listRequest = undefined;
  readRequests.clear();
  Object.assign(announcementState, {
    accountId,
    items: [],
    dailyAnnouncement: null,
    unreadCount: 0,
    total: 0,
    page: 0,
    totalPages: 0,
    loading: false,
    ready: false,
    error: "",
  });
}

function currentAccount() {
  return authState.status === "authenticated" ? authState.user?.id || "" : "";
}

/** Refreshes only the visible page; unreadCount covers all published notices. */
export async function refreshAnnouncements(page = announcementState.page) {
  const accountId = currentAccount();
  if (!accountId) return;
  if (announcementState.accountId !== accountId) resetAnnouncements(accountId);
  listRequest?.abort();
  const request = new AbortController();
  listRequest = request;
  const requestEpoch = epoch;
  const token = authState.accessToken;
  const isCurrent = () =>
    epoch === requestEpoch &&
    currentAccount() === accountId &&
    authState.accessToken === token &&
    listRequest === request;
  announcementState.loading = true;
  announcementState.error = "";
  try {
    const { data } = await authenticatedAccountRequest<AnnouncementPage>(
      `/announcements?page=${Math.max(0, Math.floor(page))}&size=20`,
      { signal: request.signal, cache: "no-store" },
    );
    if (!isCurrent()) return;
    if (!data || !Array.isArray(data.items))
      throw new Error("公告数据暂时不可用，请重试。");
    Object.assign(announcementState, {
      items: data.items,
      dailyAnnouncement:
        data.dailyAnnouncement ??
        data.items.find((item) => item.dailyReminder) ??
        null,
      total: data.total,
      page: data.page,
      totalPages: data.totalPages,
      unreadCount: data.unreadCount,
      ready: true,
    });
  } catch (cause) {
    if (isCurrent() && !request.signal.aborted)
      announcementState.error =
        cause instanceof Error ? cause.message : "公告加载失败，请重试。";
  } finally {
    if (isCurrent()) {
      announcementState.loading = false;
      listRequest = undefined;
    }
  }
}

export async function getAnnouncement(id: string, signal?: AbortSignal) {
  const { data } = await authenticatedAccountRequest<Announcement>(
    `/announcements/${encodeURIComponent(id)}`,
    { signal, cache: "no-store" },
  );
  if (!data) throw new Error("公告已撤下或暂时无法读取。");
  return data;
}

/** Never clear an unread badge before the server has acknowledged the read. */
export function markAnnouncementRead(
  id: string,
  publicationVersion?: number,
): Promise<void> {
  const key = `${id}:${publicationVersion ?? ""}`;
  const existing = readRequests.get(key);
  if (existing) return existing;
  const accountId = currentAccount();
  const requestEpoch = epoch;
  const token = authState.accessToken;
  const pending = (async () => {
    await authenticatedAccountRequest<void>(
      `/announcements/${encodeURIComponent(id)}/read`,
      {
        method: "POST",
        ...(publicationVersion === undefined
          ? {}
          : { body: JSON.stringify({ publicationVersion }) }),
      },
    );
    if (
      epoch !== requestEpoch ||
      currentAccount() !== accountId ||
      authState.accessToken !== token
    )
      return;
    // Fetch the authoritative count, including reads made on another device.
    await refreshAnnouncements();
  })().finally(() => {
    if (readRequests.get(key) === pending) readRequests.delete(key);
  });
  readRequests.set(key, pending);
  return pending;
}

export function safeAnnouncementUrl(value: string | null): string {
  if (
    !value ||
    /\s/u.test(value) ||
    Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  )
    return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
}

/** Foreground delivery, with retries on network recovery and app resume. */
export function startAnnouncementPolling(): () => void {
  const accountId = currentAccount();
  resetAnnouncements(accountId);
  let disposed = false;
  const refresh = () => {
    if (
      !disposed &&
      accountId &&
      currentAccount() === accountId &&
      document.visibilityState !== "hidden" &&
      !announcementState.loading
    )
      void refreshAnnouncements();
  };
  const timer = setInterval(refresh, 60_000);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);
  refresh();
  return () => {
    disposed = true;
    clearInterval(timer);
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("online", refresh);
    resetAnnouncements();
  };
}
