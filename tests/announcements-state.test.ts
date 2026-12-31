import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authState } from "../src/core/auth/session";
import {
  announcementState,
  markAnnouncementRead,
  refreshAnnouncements,
  resetAnnouncements,
  safeAnnouncementUrl,
  startAnnouncementPolling,
  type Announcement,
  type AnnouncementPage,
} from "../src/core/announcements";

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return {
    authState: reactive({
      status: "authenticated",
      user: { id: "account-a" },
      accessToken: "token-a",
    }),
    authenticatedAccountRequest: api.request,
  };
});

const notice: Announcement = {
  id: "notice-1",
  title: "正式版本下载",
  content: "先备份，再安装。",
  level: "important",
  actionLabel: null,
  actionUrl: null,
  publishedAt: "2026-11-12T13:00:00Z",
  readAt: null,
};
function page(
  items = [notice],
  unreadCount = items.filter((item) => !item.readAt).length,
): AnnouncementPage {
  return {
    items,
    unreadCount,
    total: items.length,
    page: 0,
    size: 20,
    totalPages: items.length ? 1 : 0,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
let stopPolling: (() => void) | undefined;
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  Object.assign(authState, {
    status: "authenticated",
    user: { id: "account-a" },
    accessToken: "token-a",
  });
  resetAnnouncements("account-a");
});
afterEach(() => {
  stopPolling?.();
  stopPolling = undefined;
  resetAnnouncements();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("公告状态与账号边界", () => {
  it("切换账号取消旧列表请求，旧响应不能覆盖新账号公告", async () => {
    const old = deferred<{ data: AnnouncementPage }>();
    api.request.mockReturnValueOnce(old.promise);
    const first = refreshAnnouncements();
    const signal = api.request.mock.calls[0]![1].signal as AbortSignal;
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    api.request.mockResolvedValueOnce({
      data: page([{ ...notice, id: "account-b-notice", title: "新账号公告" }]),
    });
    await refreshAnnouncements();
    expect(signal.aborted).toBe(true);
    old.resolve({ data: page([{ ...notice, title: "旧账号响应" }], 9) });
    await first;
    expect(announcementState.accountId).toBe("account-b");
    expect(announcementState.items.map((item) => item.title)).toEqual([
      "新账号公告",
    ]);
    expect(announcementState.unreadCount).toBe(1);
  });

  it("服务器确认已读之前保留未读，重复点击合并为一次POST", async () => {
    Object.assign(announcementState, { items: [notice], unreadCount: 1 });
    const ack = deferred<{ data: undefined }>();
    api.request.mockReturnValueOnce(ack.promise).mockResolvedValueOnce({
      data: page([{ ...notice, readAt: "2026-11-12T14:00:00Z" }], 0),
    });
    const first = markAnnouncementRead(notice.id);
    const repeated = markAnnouncementRead(notice.id);
    expect(repeated).toBe(first);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(api.request).toHaveBeenCalledWith("/announcements/notice-1/read", {
      method: "POST",
    });
    expect(announcementState.unreadCount).toBe(1);
    expect(announcementState.items[0]!.readAt).toBeNull();
    ack.resolve({ data: undefined });
    await first;
    expect(api.request).toHaveBeenCalledTimes(2);
    expect(announcementState.unreadCount).toBe(0);
    expect(announcementState.items[0]!.readAt).toBeTruthy();
  });

  it("已读POST失败不清除未读，重试成功才更新", async () => {
    Object.assign(announcementState, { items: [notice], unreadCount: 1 });
    api.request.mockRejectedValueOnce(new Error("网络中断"));
    await expect(markAnnouncementRead(notice.id)).rejects.toThrow("网络中断");
    expect(announcementState.unreadCount).toBe(1);
    api.request
      .mockResolvedValueOnce({ data: undefined })
      .mockResolvedValueOnce({
        data: page([{ ...notice, readAt: "2026-11-12T14:00:00Z" }], 0),
      });
    await markAnnouncementRead(notice.id);
    expect(
      api.request.mock.calls.filter((call) => call[1]?.method === "POST"),
    ).toHaveLength(2);
    expect(announcementState.unreadCount).toBe(0);
  });

  it("已读发送发布版本，不同版本的并发确认不会共用请求", async () => {
    Object.assign(announcementState, {
      items: [{ ...notice, publicationVersion: 2 }],
      unreadCount: 1,
    });
    const firstVersion = deferred<{ data: undefined }>();
    const nextVersion = deferred<{ data: undefined }>();
    api.request.mockImplementation((path: string, options?: RequestInit) => {
      if (options?.method === "POST") {
        const body = JSON.parse(String(options.body)) as {
          publicationVersion: number;
        };
        return body.publicationVersion === 1
          ? firstVersion.promise
          : nextVersion.promise;
      }
      return Promise.resolve({
        data: page(
          [
            {
              ...notice,
              publicationVersion: 2,
              readAt: "2026-11-12T14:00:00Z",
            },
          ],
          0,
        ),
      });
    });
    const oldRead = markAnnouncementRead(notice.id, 1);
    const sameVersion = markAnnouncementRead(notice.id, 1);
    const newRead = markAnnouncementRead(notice.id, 2);
    expect(sameVersion).toBe(oldRead);
    expect(newRead).not.toBe(oldRead);
    expect(api.request).toHaveBeenCalledTimes(2);
    expect(
      api.request.mock.calls.map((call) => JSON.parse(String(call[1].body))),
    ).toEqual([{ publicationVersion: 1 }, { publicationVersion: 2 }]);
    const oldRejected = expect(oldRead).rejects.toThrow("公告已更新");
    firstVersion.reject(new Error("公告已更新，请重新阅读。"));
    await oldRejected;
    expect(announcementState.unreadCount).toBe(1);
    expect(announcementState.items[0]!.readAt).toBeNull();
    nextVersion.resolve({ data: undefined });
    await newRead;
    expect(api.request).toHaveBeenCalledTimes(3);
    expect(announcementState.unreadCount).toBe(0);
    expect(announcementState.items[0]!.publicationVersion).toBe(2);
  });

  it("切换账号后旧已读请求完成，不触发新账号列表刷新或修改计数", async () => {
    const ack = deferred<{ data: undefined }>();
    api.request.mockReturnValueOnce(ack.promise);
    const oldRead = markAnnouncementRead(notice.id);
    Object.assign(authState, {
      user: { id: "account-b" },
      accessToken: "token-b",
    });
    resetAnnouncements("account-b");
    Object.assign(announcementState, {
      items: [{ ...notice, id: "account-b-notice" }],
      unreadCount: 4,
    });
    ack.resolve({ data: undefined });
    await oldRead;
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(announcementState.accountId).toBe("account-b");
    expect(announcementState.unreadCount).toBe(4);
    expect(announcementState.items[0]!.id).toBe("account-b-notice");
  });

  it("列表读取失败保留旧结果，重试成功恢复权威未读数", async () => {
    Object.assign(announcementState, {
      items: [notice],
      unreadCount: 1,
      ready: true,
    });
    api.request.mockRejectedValueOnce(new Error("服务暂时不可用"));
    await refreshAnnouncements();
    expect(announcementState.error).toBe("服务暂时不可用");
    expect(announcementState.items).toHaveLength(1);
    expect(announcementState.unreadCount).toBe(1);
    expect(announcementState.loading).toBe(false);
    api.request.mockResolvedValueOnce({ data: page([], 0) });
    await refreshAnnouncements();
    expect(announcementState.error).toBe("");
    expect(announcementState.items).toEqual([]);
    expect(announcementState.unreadCount).toBe(0);
  });

  it("停止轮询取消在途请求并移除定时和联网/前台重试", async () => {
    vi.useFakeTimers();
    const pending = deferred<{ data: AnnouncementPage }>();
    api.request.mockReturnValueOnce(pending.promise);
    stopPolling = startAnnouncementPolling();
    expect(api.request).toHaveBeenCalledTimes(1);
    const signal = api.request.mock.calls[0]![1].signal as AbortSignal;
    stopPolling();
    stopPolling = undefined;
    expect(signal.aborted).toBe(true);
    pending.resolve({ data: page() });
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(180000);
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(announcementState.accountId).toBe("");
    expect(announcementState.items).toEqual([]);
  });

  it("后台隐藏时不拉取，恢复前台或网络后重试", async () => {
    vi.useFakeTimers();
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    api.request.mockResolvedValue({ data: page() });
    stopPolling = startAnnouncementPolling();
    await vi.advanceTimersByTimeAsync(60000);
    expect(api.request).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    await Promise.resolve();
    expect(api.request).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("online"));
    await Promise.resolve();
    await Promise.resolve();
    expect(api.request).toHaveBeenCalledTimes(2);
  });

  it("公告按钮只允许无凭据和控制字符的HTTPS地址", () => {
    expect(
      safeAnnouncementUrl("https://app.example.org/downloads"),
    ).toBe("https://app.example.org/downloads");
    for (const value of [
      null,
      "",
      "javascript:alert(1)",
      "data:text/html,1",
      "http://example.com",
      "https://user:pass@example.com",
      "https://example.com/\npath",
      "https://example.com/a b",
      "https://example.com/" + String.fromCharCode(0),
    ])
      expect(safeAnnouncementUrl(value)).toBe("");
  });
});
