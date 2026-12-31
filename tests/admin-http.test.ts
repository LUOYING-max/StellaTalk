import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn<typeof fetch>();

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function pendingRequest() {
  fetchMock.mockImplementation(
    (_url, options) =>
      new Promise((_resolve, reject) => {
        const signal = options?.signal;
        if (signal?.aborted) reject(signal.reason);
        else
          signal?.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
      }),
  );
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  sessionStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  // Older Android WebViews provide AbortController but neither static helper.
  vi.stubGlobal("AbortSignal", {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("后台请求在旧 WebView 中的取消与超时", () => {
  it("视频使用原始二进制和视频 MIME，上传可使用独立的五分钟超时", async () => {
    const { adminRequest } = await import("../src/admin/http");
    pendingRequest();
    const video = new Blob([new Uint8Array(32)], { type: "video/mp4" });
    const pending = adminRequest(
      "/admin/tutorials/api-configuration/video?revision=1",
      {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: video,
        timeoutMs: 300000,
      },
    ).catch((error: unknown) => error);
    const options = fetchMock.mock.calls[0]![1]!;
    expect(options.body).toBe(video);
    expect(new Headers(options.headers).get("Content-Type")).toBe("video/mp4");
    await vi.advanceTimersByTimeAsync(15000);
    expect(options.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(285000);
    expect(options.signal?.aborted).toBe(true);
    expect(await pending).toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(vi.getTimerCount()).toBe(0);
  });
  it("普通管理员可以授权、读取素材列表并上传草稿", async () => {
    const { unlockExistingAdminSession, adminSession } =
      await import("../src/admin/session");
    const { adminApi } = await import("../src/admin/api");
    const administrator = {
      id: "delegated",
      username: "delegated",
      displayName: "普通管理员",
      role: "admin",
    };
    const draft = { id: "new-media", status: "draft" };
    fetchMock
      .mockResolvedValueOnce(
        response({
          grantToken: "admin-grant",
          expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
          administrator,
        }),
      )
      .mockResolvedValueOnce(response({ items: [] }))
      .mockResolvedValueOnce(
        response({ items: [], total: 0, page: 0, size: 24 }),
      )
      .mockResolvedValueOnce(response(draft, 201));
    await unlockExistingAdminSession("software-token", "admin-key");
    expect(adminSession.identity?.role).toBe("admin");
    const sessionTimerCount = vi.getTimerCount();
    const controller = new AbortController();
    await adminApi.mediaPacks(controller.signal);
    await adminApi.media({}, controller.signal);
    const input = {
      packId: "character-snowbell",
      kind: "image" as const,
      name: "夜晚",
      category: "日常",
      tags: ["夜晚"],
      dataUrl: "data:image/png;base64,AQI=",
    };
    await expect(
      adminApi.createMedia(input, controller.signal),
    ).resolves.toEqual(draft);
    const [url, options] = fetchMock.mock.calls[3]!;
    expect(String(url)).toMatch(/\/admin\/media$/);
    expect(options?.method).toBe("POST");
    expect(JSON.parse(String(options?.body))).toEqual(input);
    const headers = new Headers(options?.headers);
    expect(headers.get("Authorization")).toBe("Bearer software-token");
    expect(headers.get("X-Admin-Grant")).toBe("admin-grant");
    expect(options?.signal?.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(sessionTimerCount);
  });

  it("外部取消会中断请求并保留取消原因", async () => {
    const { adminRequest } = await import("../src/admin/http");
    pendingRequest();
    const controller = new AbortController();
    const reason = new DOMException("Leaving media page", "AbortError");
    const pending = adminRequest("/admin/media", {
      signal: controller.signal,
    }).catch((error: unknown) => error);
    controller.abort(reason);
    expect(await pending).toBe(reason);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("已取消的外部信号不会恢复为有效请求", async () => {
    const { adminRequest } = await import("../src/admin/http");
    pendingRequest();
    const controller = new AbortController();
    controller.abort();
    await expect(
      adminRequest("/admin/media", { signal: controller.signal }),
    ).rejects.toBe(controller.signal.reason);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("15秒超时仍然终止无响应请求并显示可读错误", async () => {
    const { adminRequest } = await import("../src/admin/http");
    pendingRequest();
    const pending = adminRequest("/admin/media").catch(
      (error: unknown) => error,
    );
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;
    await vi.advanceTimersByTimeAsync(14_999);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    expect(await pending).toMatchObject({
      code: "SERVICE_UNAVAILABLE",
      message: "无法连接后台服务，请稍后重试。",
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("成功后移除外部取消监听，不再延迟中断已完成请求", async () => {
    const { adminRequest } = await import("../src/admin/http");
    fetchMock.mockResolvedValue(response({ items: [] }));
    const controller = new AbortController();
    await adminRequest("/admin/media", { signal: controller.signal });
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;
    controller.abort();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(signal?.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("解析错误和服务端拒绝也会清理超时任务", async () => {
    const { adminRequest } = await import("../src/admin/http");
    fetchMock.mockResolvedValueOnce(new Response("not json", { status: 502 }));
    await expect(adminRequest("/admin/media")).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
      status: 502,
    });
    expect(vi.getTimerCount()).toBe(0);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { code: "FORBIDDEN", safeMessage: "当前操作不可用。" },
        }),
        { status: 403 },
      ),
    );
    await expect(adminRequest("/admin/media")).rejects.toMatchObject({
      code: "FORBIDDEN",
      status: 403,
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});
