import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loginAccount, logoutAccount } from "../src/core/auth/session";
import { readWebpage } from "../src/core/agent/webpage";

const user = {
  id: "reader-a",
  username: "reader-a",
  displayName: "读者",
  email: "reader@example.test",
  emailVerified: true,
  avatar: null,
  bio: "",
  locale: "zh-CN",
  timeZone: "Asia/Shanghai",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};
const page = {
  url: "https://example.com/article",
  title: "文章",
  content: "真实正文",
  truncated: false,
};
const json = (data: unknown) =>
  new Response(JSON.stringify({ data }), {
    headers: { "content-type": "application/json" },
  });
beforeEach(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json({ accessToken: "reader-token-a", user })),
  );
  await loginAccount("reader-a", "fixture-password");
});
afterEach(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 204 })),
  );
  await logoutAccount();
  vi.unstubAllGlobals();
});

describe("网页读取认证与取消", () => {
  it("通过认证接口提交链接，校验响应并拒绝非网页URL", async () => {
    const fetcher = vi.fn(async () => json(page));
    vi.stubGlobal("fetch", fetcher);
    await expect(
      readWebpage(page.url, new AbortController().signal),
    ).resolves.toEqual(page);
    const [url, options] = (
      fetcher.mock.calls as unknown as [string, RequestInit][]
    )[0]!;
    expect(url).toMatch(/\/api\/v1\/me\/agent\/webpage$/);
    expect(new Headers(options.headers).get("Authorization")).toBe(
      "Bearer reader-token-a",
    );
    expect(JSON.parse(String(options.body))).toEqual({ url: page.url });
    await expect(
      readWebpage("file:///private", new AbortController().signal),
    ).rejects.toThrow("HTTP");
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("账号切换后丢弃前一账号迟到的网页结果", async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/auth/login")
          ? json({
              accessToken: "reader-token-b",
              user: { ...user, id: "reader-b" },
            })
          : new Promise<Response>((resolve) => {
              finish = resolve;
            }),
      ),
    );
    const operation = readWebpage(page.url, new AbortController().signal);
    await loginAccount("reader-b", "fixture-password");
    finish(json(page));
    await expect(operation).rejects.toMatchObject({ code: "SESSION_CHANGED" });
  });
  it("停止时传递取消信号，且不接受无效读取结果", async () => {
    let requestedSignal!: AbortSignal;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (_url: string, options: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            requestedSignal = options.signal!;
            requestedSignal.addEventListener(
              "abort",
              () => reject(new Error("aborted")),
              { once: true },
            );
          }),
      ),
    );
    const controller = new AbortController();
    const operation = readWebpage(page.url, controller.signal);
    controller.abort();
    await expect(operation).rejects.toThrow();
    expect(requestedSignal.aborted).toBe(true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ ...page, content: null })),
    );
    await expect(
      readWebpage(page.url, new AbortController().signal),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it.each([
    {
      code: "WEBPAGE_ACCESS_DENIED",
      message: "目标网站拒绝公开读取（HTTP 403），要求人机验证，尚未获取正文。",
    },
    {
      code: "WEBPAGE_EMPTY",
      message: "网页没有可直接读取的正文，可能由 JavaScript 动态加载。",
    },
    {
      code: "WEBPAGE_NOT_FOUND",
      message: "网页不存在或已被移除。",
    },
  ])("保留目标网站的明确失败原因 $code", async ({ code, message }) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { code, safeMessage: message },
            }),
            { status: 502, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    await expect(
      readWebpage(page.url, new AbortController().signal),
    ).rejects.toMatchObject({ code, message });
  });

  it("服务连接失败与网页访问受限使用不同原因", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await expect(
      readWebpage(page.url, new AbortController().signal),
    ).rejects.toMatchObject({
      code: "WEBPAGE_SERVICE_UNAVAILABLE",
      message: expect.stringContaining("无法连接网页读取服务"),
    });
  });

  it("账号服务缺少网页接口时提示功能未就绪，不误称目标网页不存在", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { code: "HTTP_404", safeMessage: "Not Found" },
            }),
            { status: 404, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    await expect(
      readWebpage(page.url, new AbortController().signal),
    ).rejects.toMatchObject({
      code: "WEBPAGE_SERVICE_NOT_READY",
      message: expect.stringContaining("尚未提供网页读取功能"),
    });
  });
});
