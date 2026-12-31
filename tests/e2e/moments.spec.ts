import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import { mockWorkspaceAccount } from "./workspace-account";
import type { MomentConfig, MomentPost } from "../../src/core/moments/types";

const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};
const stamp = Date.UTC(2026, 10, 13, 8, 20);
const artifact = (name: string) => `artifacts/moments/${name}.png`;

function landscape() {
  const width = 600,
    height = 380;
  const pixels = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * (width * 4 + 1) + x * 4 + 1;
      const mountain = y > 210 + Math.sin(x / 75) * 36;
      const foreground = y > 285 + Math.sin(x / 95 + 1) * 20;
      const sun = (x - 460) ** 2 + (y - 83) ** 2 < 33 ** 2;
      const color = foreground
        ? [111, 154, 154]
        : mountain
          ? [171, 194, 189]
          : sun
            ? [255, 241, 205]
            : [221 - y * 0.05, 236 - y * 0.03, 236 - y * 0.02];
      pixels[at] = color[0]!;
      pixels[at + 1] = color[1]!;
      pixels[at + 2] = color[2]!;
      pixels[at + 3] = 255;
    }
  function chunk(name: string, data: Buffer) {
    const type = Buffer.from(name),
      payload = Buffer.concat([type, data]);
    let crc = 0xffffffff;
    for (const byte of payload) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++)
        crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    const length = Buffer.alloc(4),
      check = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    check.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([length, payload, check]);
  }
  const dimensions = Buffer.alloc(13);
  dimensions.writeUInt32BE(width);
  dimensions.writeUInt32BE(height, 4);
  dimensions[8] = 8;
  dimensions[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", dimensions),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function config(personaId: string): MomentConfig {
  return {
    personaId,
    version: 1,
    enabled: true,
    dailyLimit: 1,
    timezone: "Asia/Shanghai",
    quietStart: "23:00",
    quietEnd: "08:00",
    mediaPolicy: "mixed",
    mediaServerId: null,
    mediaToolName: null,
    mediaArguments: null,
    notificationsEnabled: true,
    nextPublishAt: stamp + 3600000,
    lastPublishedAt: stamp,
    publishedToday: 1,
    lastOutcome: "published",
    errorMessage: "",
    mediaStatus: "ready",
  };
}
function initialPosts(): MomentPost[] {
  return [
    {
      id: "moment-xixi",
      personaId: "moment-persona-xixi",
      senderName: "汐汐",
      avatar: "汐",
      content:
        "路过窗边的时候，刚好接住了一小片阳光。\n\n想把这份安静也分给你——今天有好好照顾自己吗？",
      media: [
        {
          type: "image",
          url: "https://media.example.test/quiet-afternoon.png",
          alt: "安静的远山与午后日光",
        },
      ],
      createdAt: stamp,
      liked: false,
      likeCount: 0,
      comments: [
        {
          id: "comment-first",
          author: "user",
          content: "今天的光真的很温柔。",
          createdAt: stamp + 1000,
        },
        {
          id: "comment-reply",
          author: "ai",
          replyTo: "comment-first",
          content: "那就让它多陪我们一会儿。",
          createdAt: stamp + 2000,
        },
      ],
      commentCount: 2,
      readAt: null,
      mediaStatus: "ready",
      mediaError: "",
    },
    {
      id: "moment-momo",
      personaId: "moment-persona-momo",
      senderName: "桃桃",
      avatar: "桃",
      content:
        "今天的小目标：把喜欢的歌再听一遍，把没说出口的开心分享给你。\n你的今日歌单是什么？",
      media: [],
      createdAt: stamp - 60000,
      liked: true,
      likeCount: 1,
      comments: [],
      commentCount: 0,
      readAt: stamp,
      mediaStatus: "none",
      mediaError: "",
    },
    {
      id: "moment-xixi-older",
      personaId: "moment-persona-xixi",
      senderName: "汐汐",
      avatar: "汐",
      content: "夜晚适合慢下来。把今天的小烦恼先放在这里，明天再一起想办法。",
      media: [],
      createdAt: stamp - 86400000,
      liked: false,
      likeCount: 0,
      comments: [],
      commentCount: 0,
      readAt: stamp,
      mediaStatus: "none",
      mediaError: "",
    },
  ];
}

async function setup(page: Page) {
  await mkdir("artifacts/moments", { recursive: true });
  await mockWorkspaceAccount(page);
  const state = {
    posts: initialPosts().map((post) => ({
      ...post,
      author: "ai" as const,
      version: 1,
      revision: 1,
      updatedAt: post.createdAt,
    })) as MomentPost[],
    configs: [config("moment-persona-xixi"), config("moment-persona-momo")],
    saved: [] as Record<string, unknown>[],
    requests: [] as string[],
    failNextFeed: false,
    feedUnavailable: false,
    failNextComment: false,
    failNextCommentDelete: false,
    failNextLike: false,
    failNextPost: false,
    published: [] as Record<string, unknown>[],
    updates: [] as {
      ids: string[];
      revisions: number[];
      returned: number;
      mediaLength: number;
      items: string[];
      deletedIds: string[];
      after: string | null;
      cursor: string | null;
    }[],
    comments: [] as Record<string, unknown>[],
  };
  const json = (route: Route, data: unknown) =>
    route.fulfill({ headers, json: { data } });
  await page.route("https://media.example.test/**", (route) =>
    route.fulfill({ contentType: "image/png", body: landscape() }),
  );
  await page.route("**/api/v1/me/agent/mcp/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (path.endsWith("/servers"))
      return json(route, [
        {
          id: "images",
          name: "图片搜索",
          url: "https://mcp.example.test",
          enabled: true,
          hasToken: false,
        },
        {
          id: "not-authorized",
          name: "未授权服务",
          url: "https://other.example.test",
          enabled: true,
          hasToken: false,
        },
      ]);
    if (path.endsWith("/tools"))
      return json(route, [
        {
          serverId: "images",
          serverName: "图片搜索",
          name: "image_search",
          description: "根据关键词查找适合分享的图片。",
          inputSchema: {
            type: "object",
            required: ["query"],
            properties: {
              query: { type: "string", title: "图片关键词" },
              limit: { type: "integer", title: "结果数量" },
            },
          },
          annotations: { readOnlyHint: true },
        },
        {
          serverId: "not-authorized",
          serverName: "未授权服务",
          name: "search",
          description: "",
          inputSchema: {},
          annotations: { readOnlyHint: true },
        },
        {
          serverId: "images",
          serverName: "图片搜索",
          name: "delete_image",
          description: "不可选择的写入工具",
          inputSchema: {},
          annotations: { destructiveHint: true, readOnlyHint: false },
        },
      ]);
    throw new Error(`E2E 不允许实际调用 MCP：${path}`);
  });
  await page.route("**/api/v1/me/moments**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace(/^\/api\/v1\/me\/moments\/?/, ""),
      method = request.method();
    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    state.requests.push(`${method} ${path}`);
    if ((path === "configs" && method === "GET") || path === "sync")
      return json(route, state.configs);
    if (path === "notifications") return json(route, []);
    if ((path === "posts/sync" || !path) && state.feedUnavailable)
      return route.abort("internetdisconnected");
    if (path === "posts/sync") {
      if (state.failNextFeed) {
        state.failNextFeed = false;
        return route.fulfill({
          status: 503,
          headers,
          json: {
            error: {
              code: "UNAVAILABLE",
              safeMessage: "动态服务暂不可用，请重试。",
            },
          },
        });
      }
      const ids = (url.searchParams.get("ids") || "")
        .split(",")
        .filter(Boolean);
      const revisions = (url.searchParams.get("revisions") || "")
        .split(",")
        .map(Number);
      const filtered = state.posts
        .filter(
          (post) =>
            !url.searchParams.get("personaId") ||
            post.personaId === url.searchParams.get("personaId"),
        )
        .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
      const changed = filtered.filter(
        (post) =>
          ids.includes(post.id) &&
          (post.revision ?? 1) !== (revisions[ids.indexOf(post.id)] ?? 0),
      );
      const deletedIds = ids.filter(
        (id) => !filtered.some((post) => post.id === id),
      );
      const decode = (value: string | null) => {
        if (!value) return null;
        const decoded = Buffer.from(value, "base64url").toString();
        const separator = decoded.indexOf(":");
        return {
          at: Number(decoded.slice(0, separator)),
          id: decoded.slice(separator + 1),
        };
      };
      const after = decode(url.searchParams.get("after"));
      const cursor = decode(url.searchParams.get("cursor"));
      const newer =
        url.searchParams.get("updatesOnly") === "true"
          ? []
          : filtered.filter(
              (post) =>
                (!after ||
                  post.createdAt > after.at ||
                  (post.createdAt === after.at && post.id > after.id)) &&
                (!cursor ||
                  post.createdAt < cursor.at ||
                  (post.createdAt === cursor.at && post.id < cursor.id)),
            );
      const limit = Number(url.searchParams.get("limit") || 50);
      const items = newer.slice(0, limit);
      const last = items.at(-1);
      const nextCursor =
        newer.length > limit && last
          ? Buffer.from(`${last.createdAt}:${last.id}`).toString("base64url")
          : null;
      state.updates.push({
        ids,
        revisions,
        returned: changed.length,
        items: items.map((post) => post.id),
        deletedIds,
        after: url.searchParams.get("after"),
        cursor: url.searchParams.get("cursor"),
        mediaLength: changed.reduce(
          (length, post) =>
            length +
            post.media.reduce((size, media) => size + media.url.length, 0),
          0,
        ),
      });
      return json(route, { items, nextCursor, updated: changed, deletedIds });
    }
    if (path === "posts" && method === "POST") {
      const body = request.postDataJSON();
      const previous = state.published.find(
        (entry) => entry.clientRequestId === body.clientRequestId,
      );
      state.published.push(body);
      if (previous)
        return json(
          route,
          state.posts.find(
            (post) => post.id === `moment-user-${body.clientRequestId}`,
          ),
        );
      const created: MomentPost = {
        id: `moment-user-${body.clientRequestId}`,
        personaId: "",
        author: "user",
        senderName: "小樱",
        avatar: "我",
        content: body.content,
        media: body.media,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        version: 1,
        revision: 1,
        liked: false,
        likeCount: 0,
        likes: [],
        comments: [],
        commentCount: 0,
        readAt: null,
        mediaStatus: body.media.length ? "ready" : "none",
        mediaError: "",
      };
      state.posts.unshift(created);
      if (state.failNextPost) {
        state.failNextPost = false;
        return route.fulfill({
          status: 503,
          headers,
          json: {
            error: {
              code: "UNAVAILABLE",
              safeMessage: "发布暂未确认，内容已保留，请重试。",
            },
          },
        });
      }
      return json(route, created);
    }
    if (path.startsWith("notifications/") && path.endsWith("/read"))
      return json(route, null);
    if (path === "stats") {
      const posts = state.posts.filter(
        (post) =>
          !url.searchParams.get("personaId") ||
          post.personaId === url.searchParams.get("personaId"),
      );
      return json(route, {
        postCount: posts.length,
        imageCount: posts.reduce((sum, post) => sum + post.media.length, 0),
        commentCount: posts.reduce((sum, post) => sum + post.commentCount, 0),
      });
    }
    if (path.startsWith("configs/") && method === "PUT") {
      const personaId = path.split("/")[1]!,
        body = request.postDataJSON();
      state.saved.push(body);
      const index = state.configs.findIndex(
          (item) => item.personaId === personaId,
        ),
        old = state.configs[index]!;
      state.configs[index] = {
        ...old,
        ...body,
        version: old.version + 1,
        notificationsEnabled: true,
      };
      return json(route, state.configs[index]);
    }
    if (!path && method === "GET") {
      if (state.failNextFeed) {
        state.failNextFeed = false;
        return route.fulfill({
          status: 503,
          headers,
          json: {
            error: {
              code: "UNAVAILABLE",
              safeMessage: "动态服务暂不可用，请重试。",
            },
          },
        });
      }
      const filtered = state.posts.filter(
        (post) =>
          !url.searchParams.get("personaId") ||
          post.personaId === url.searchParams.get("personaId"),
      );
      return json(route, {
        items: url.searchParams.get("cursor")
          ? filtered.slice(2)
          : filtered.slice(0, 2),
        nextCursor:
          !url.searchParams.get("cursor") && filtered.length > 2
            ? "older"
            : null,
      });
    }
    if (path.startsWith("personas/") && path.endsWith("/publish")) {
      const personaId = path.split("/")[1]!,
        existing = state.posts.find((post) => post.personaId === personaId)!;
      const created = {
        ...existing,
        id: `moment-published-${state.posts.length}`,
        content: "这是一条由本地测试服务生成的动态。",
        createdAt: Date.now(),
        comments: [],
        commentCount: 0,
      };
      state.posts.unshift(created);
      return json(route, {
        config: state.configs.find((item) => item.personaId === personaId),
        post: created,
      });
    }
    const [, postId, action, commentId] = path.split("/"),
      post = state.posts.find((item) => item.id === postId);
    if (post && path.startsWith("posts/")) {
      if (!action && method === "GET") return json(route, post);
      if (!action && method === "DELETE") {
        state.posts = state.posts.filter((item) => item.id !== postId);
        return json(route, null);
      }
      if (action === "like") {
        if (state.failNextLike) {
          state.failNextLike = false;
          return route.fulfill({
            status: 503,
            headers,
            json: {
              error: {
                code: "UNAVAILABLE",
                safeMessage: "喜欢未保存，请重试。",
              },
            },
          });
        }
        post.liked = request.postDataJSON().liked;
        post.likeCount = Number(post.liked);
        post.revision = (post.revision ?? 1) + 1;
        post.updatedAt = Date.now();
        return json(route, post);
      }
      if (action === "comments" && method === "POST") {
        const body = request.postDataJSON();
        state.comments.push(body);
        if (state.failNextComment) {
          state.failNextComment = false;
          return route.fulfill({
            status: 503,
            headers,
            json: {
              error: {
                code: "UNAVAILABLE",
                safeMessage: "评论发送失败，请重试。",
              },
            },
          });
        }
        post.comments.push({
          id: `comment-${post.comments.length}`,
          author: "user",
          content: body.content,
          createdAt: Date.now(),
        });
        post.commentCount = post.comments.length;
        post.revision = (post.revision ?? 1) + 1;
        post.updatedAt = Date.now();
        return json(route, post);
      }
      if (action === "comments" && method === "DELETE") {
        if (state.failNextCommentDelete) {
          state.failNextCommentDelete = false;
          return route.fulfill({
            status: 503,
            headers,
            json: {
              error: {
                code: "UNAVAILABLE",
                safeMessage: "评论撤回失败，请重试。",
              },
            },
          });
        }
        post.comments = post.comments.filter((item) => item.id !== commentId);
        post.commentCount = post.comments.length;
        post.revision = (post.revision ?? 1) + 1;
        post.updatedAt = Date.now();
        return json(route, post);
      }
    }
    await route.fulfill({
      status: 404,
      headers,
      json: { error: { code: "NOT_FOUND", safeMessage: "动态不存在。" } },
    });
  });
  await page.goto("/moments", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".moments-page")).toBeVisible({ timeout: 20000 });
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts",
      storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const createdAt = Date.now();
    await db.ai_connections.put({
      id: "moment-connection",
      providerType: "openai",
      displayName: "仅供界面测试",
      baseUrl: "https://never-called.example.test",
      apiKeyRef: "moment-test-credential",
      defaultModel: "test-model",
      enabled: true,
      requestTimeoutMs: 30000,
      maxRetries: 0,
      createdAt,
      updatedAt: createdAt,
    });
    await db.personas.bulkPut([
      {
        id: "moment-persona-xixi",
        name: "汐汐",
        avatar: "汐",
        description: "在平凡的小事里，认真地偏爱你。",
        systemPrompt: "仅供界面测试的温柔伙伴。",
        connectionId: "moment-connection",
        model: "test-model",
        temperature: 0.7,
        maxOutputTokens: 2000,
        memoryEnabled: true,
        agent: { enabled: true, tools: ["mcp:images"], maxToolCalls: 3 },
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "moment-persona-momo",
        name: "桃桃",
        avatar: "桃",
        description: "今天也想和你分享一点小开心。",
        systemPrompt: "仅供界面测试的开朗伙伴。",
        connectionId: "moment-connection",
        model: "test-model",
        temperature: 0.7,
        maxOutputTokens: 2000,
        memoryEnabled: true,
        createdAt,
        updatedAt: createdAt,
      },
    ]);
    const store = useWorkspaceStore();
    await store.refresh();
    await store.setSettings({
      userName: "小樱",
      userSignature: "把普通的日子，过得有一点闪光。",
      theme: "light",
    });
  });
  return state;
}

async function navigate(page: Page, path: string) {
  await expect(page.locator("#main-content")).toBeVisible();
  await page.evaluate((target) => {
    history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
  await expect(page).toHaveURL(
    path === "/profile"
      ? /\/chats$/
      : new RegExp(`${path.replace(/[?]/g, "\\?")}$`),
  );
  const selector = path.startsWith("/personas/")
    ? ".persona-profile-page"
    : path === "/settings/personas"
      ? ".personas-page"
      : path === "/settings/connections"
        ? ".connections-page"
        : path === "/profile"
          ? ".profile-drawer"
          : ".moments-page";
  await expect(page.locator(selector)).toBeVisible();
  await page.locator("#main-content").evaluate((element) => {
    element.scrollTop = 0;
  });
}
async function choose(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
async function noOverflow(page: Page) {
  expect(
    await page
      .locator("#main-content")
      .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
  ).toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

async function persistedFeed(page: Page, personaId = "") {
  return page.evaluate(async (key) => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    const record = await db.moment_feeds.get(key);
    return record
      ? {
          accountId: record.accountId,
          ids: record.posts.map((post: MomentPost) => post.id),
        }
      : null;
  }, personaId);
}

test("静默合并新动态、评论修订与删除，保留正在输入的草稿和焦点", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page);
  const first = page.locator('.moment-post[data-post-id="moment-xixi"]');
  await expect(first.locator(".moment-comment")).toHaveCount(2);
  await first
    .getByRole("button", { name: "评论这条动态", exact: true })
    .click();
  const draft = first.getByLabel("评论内容", { exact: true });
  await draft.fill("后台有变化时，也不要丢掉这段话。");
  const post = state.posts.find((item) => item.id === "moment-xixi")!;
  post.comments.push({
    id: "comment-background",
    author: "ai",
    content: "悄悄补上一句新的回复。",
    createdAt: stamp + 3000,
  });
  post.commentCount = post.comments.length;
  post.revision = 2;
  const added: MomentPost = {
    ...post,
    id: "moment-xixi-new",
    createdAt: stamp + 60000,
    content: "自动出现的新动态",
    media: [],
    comments: [],
    commentCount: 0,
    revision: 1,
  };
  state.posts = [
    added,
    ...state.posts.filter((item) => item.id !== "moment-momo"),
  ];
  await page.evaluate(() =>
    window.dispatchEvent(new Event("stellatalk:moments-arrived")),
  );
  await expect(page.locator(".moment-post")).toHaveCount(2);
  await expect(page.locator(".moment-post").first()).toHaveAttribute(
    "data-post-id",
    added.id,
  );
  await expect(
    page.locator('.moment-post[data-post-id="moment-momo"]'),
  ).toHaveCount(0);
  await expect(first.locator(".moment-comment")).toHaveCount(3);
  await expect(
    first.getByText("：悄悄补上一句新的回复。", { exact: true }),
  ).toBeVisible();
  await expect(draft).toHaveValue("后台有变化时，也不要丢掉这段话。");
  await expect(draft).toBeFocused();
  await expect(page.locator(".moment-new-notice")).toHaveCount(0);
  await expect(page.locator(".moment-feed-error")).toHaveCount(0);
  expect(state.updates.at(-1)).toMatchObject({
    returned: 1,
    items: [added.id],
    deletedIds: ["moment-momo"],
  });
  expect(
    Buffer.from(state.updates.at(-1)!.after!, "base64url").toString(),
  ).toBe(`${stamp}:moment-xixi`);
  post.comments = post.comments.filter(
    (comment) => comment.id !== "comment-first",
  );
  post.commentCount = post.comments.length;
  post.revision = 3;
  await page.evaluate(() =>
    window.dispatchEvent(new Event("stellatalk:moments-arrived")),
  );
  await expect(first.locator('[data-comment-id="comment-first"]')).toHaveCount(
    0,
  );
  await expect(
    first.locator('[data-comment-id="comment-reply"]'),
  ).toBeVisible();
  await expect(first.locator(".moment-comment")).toHaveCount(2);
  await expect(draft).toHaveValue("后台有变化时，也不要丢掉这段话。");
  const before = state.updates.length;
  await page.evaluate(() =>
    window.dispatchEvent(new Event("stellatalk:moments-arrived")),
  );
  await expect.poll(() => state.updates.length).toBe(before + 1);
  expect(state.updates.at(-1)).toMatchObject({
    returned: 0,
    items: [],
    deletedIds: [],
    mediaLength: 0,
  });
  expect(state.requests.filter((request) => request === "GET ")).toHaveLength(
    1,
  );
});

test("已加载分页和伙伴动态在返回与离线重载后恢复本地缓存，联网仅拉增量", async ({
  page,
}) => {
  const state = await setup(page);
  await page.getByRole("button", { name: "加载更多", exact: true }).click();
  await expect(page.locator(".moment-post")).toHaveCount(3);
  await expect
    .poll(async () => (await persistedFeed(page))?.ids.length)
    .toBe(3);
  await navigate(page, "/personas/moment-persona-xixi");
  await expect(page.locator(".moment-post")).toHaveCount(2);
  await expect
    .poll(
      async () =>
        (await persistedFeed(page, "moment-persona-xixi"))?.ids.length,
    )
    .toBe(2);
  await navigate(page, "/moments");
  await expect(page.locator(".moment-post")).toHaveCount(3);
  const initialRequests = state.requests.filter(
    (request) => request === "GET ",
  ).length;
  expect(initialRequests).toBe(3);
  state.feedUnavailable = true;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => false,
    });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".moments-page")).toBeVisible();
  await expect(page.locator(".moment-post")).toHaveCount(3);
  await expect(page.locator('[data-comment-id="comment-first"]')).toBeVisible();
  await expect(page.locator(".moment-feed-error")).toHaveCount(0);
  expect((await persistedFeed(page))?.accountId).toBe("workspace-ui-test");
  expect(state.requests.filter((request) => request === "GET ")).toHaveLength(
    initialRequests,
  );
  state.feedUnavailable = false;
  const post = state.posts.find((item) => item.id === "moment-xixi")!;
  post.content = "重新联网后，已保存的动态通过增量更新。";
  post.revision = 2;
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => true,
    });
    window.dispatchEvent(new Event("online"));
  });
  await expect(
    page.locator('.moment-post[data-post-id="moment-xixi"] .moment-content'),
  ).toHaveText(post.content);
  await expect(page.locator(".moment-post")).toHaveCount(3);
  expect(state.requests.filter((request) => request === "GET ")).toHaveLength(
    initialRequests,
  );
});

test("同一浏览器切换账号时只恢复当前账号的本地动态", async ({ page }) => {
  const state = await setup(page);
  await expect(page.locator(".moment-post")).toHaveCount(2);
  await expect
    .poll(async () => (await persistedFeed(page))?.ids.length)
    .toBe(2);
  const original = [...state.posts];
  const firstAccount = "workspace-ui-test";
  const secondAccount = "workspace-second-test";
  let accountId = secondAccount;
  await page.route("**/api/v1/me", (route) =>
    route.fulfill({
      headers,
      json: {
        data: {
          id: accountId,
          username: accountId,
          displayName: "另一个账号",
          email: `${accountId}@example.test`,
          emailVerified: true,
          avatar: null,
          bio: "",
          locale: "zh-CN",
          timeZone: "Asia/Shanghai",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      },
    }),
  );
  await page.route("**/api/v1/me/vault**", async (route) => {
    if (accountId === firstAccount) return route.fallback();
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (route.request().method() === "GET")
      return route.fulfill({ headers, json: { data: [] } });
    const body = route.request().postDataJSON();
    const [, , , , , kind, id] = new URL(route.request().url()).pathname.split(
      "/",
    );
    return route.fulfill({
      headers,
      json: {
        data: {
          kind,
          id,
          data: body.data,
          deleted: false,
          version: body.version + 1,
          updatedAt: new Date().toISOString(),
        },
      },
    });
  });
  await page.evaluate(
    ({ from, to }) => {
      for (const prefix of [
        "stellatalk:legal-consent:v1:",
        "stellatalk:onboarding:v1:",
      ]) {
        const record = JSON.parse(localStorage.getItem(`${prefix}${from}`)!);
        localStorage.setItem(
          `${prefix}${to}`,
          JSON.stringify({ ...record, accountId: to }),
        );
      }
    },
    { from: firstAccount, to: secondAccount },
  );
  state.feedUnavailable = true;
  state.posts = [];
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".moments-page")).toBeVisible();
  await expect(page.locator(".moment-feed-error")).toBeVisible();
  await expect(page.locator(".moment-post")).toHaveCount(0);
  expect(await persistedFeed(page)).toBeNull();
  state.feedUnavailable = false;
  const secondPost = {
    ...original[0]!,
    id: "moment-second-account",
    content: "只属于第二个账号的动态。",
    comments: [],
    commentCount: 0,
  };
  state.posts = [secondPost];
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.locator(".moment-post")).toHaveCount(1);
  await expect(page.locator(".moment-content")).toHaveText(secondPost.content);
  await expect
    .poll(async () => (await persistedFeed(page))?.accountId)
    .toBe(secondAccount);
  accountId = firstAccount;
  state.posts = original;
  state.feedUnavailable = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".moments-page")).toBeVisible();
  await expect(page.locator(".moment-post")).toHaveCount(2);
  await expect(
    page.locator('.moment-post[data-post-id="moment-second-account"]'),
  ).toHaveCount(0);
  expect((await persistedFeed(page))?.accountId).toBe(firstAccount);
});

test("动态图片复用聊天同款全屏预览并可保存", async ({ page }) => {
  test.setTimeout(90000);
  await setup(page);
  await navigate(page, "/moments/moment-xixi");
  for (const [width, theme] of [
    [390, "light"],
    [320, "dark"],
    [1366, "light"],
  ] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(async (value) => {
      const storePath = "/src/stores/workspace.ts";
      const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
      await useWorkspaceStore().setSettings({ theme: value });
    }, theme);
    const picture = page
      .locator('.moment-post[data-post-id="moment-xixi"]')
      .getByRole("button", { name: "查看图片1", exact: true });
    await picture.click();
    const viewer = page.getByRole("dialog", { name: "图片预览", exact: true });
    await expect(viewer).toBeVisible();
    await expect(viewer.locator(".media-full-preview")).toBeVisible();
    const imageBounds = await viewer
      .locator(".media-full-preview")
      .boundingBox();
    expect(imageBounds!.x).toBeGreaterThanOrEqual(0);
    expect(imageBounds!.x + imageBounds!.width).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: artifact(`media-preview-${width}-${theme}`),
      fullPage: true,
    });
    const downloading = page.waitForEvent("download");
    await viewer.getByRole("button", { name: "保存图片", exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/\.(?:png|webp|jpe?g)$/i);
    await viewer
      .getByRole("button", { name: "关闭图片预览", exact: true })
      .click();
    await expect(viewer).toHaveCount(0);
    await expect(picture).toBeFocused();
    await picture.click();
    await expect(
      page.getByRole("dialog", { name: "图片预览", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "图片预览", exact: true }),
    ).toHaveCount(0);
    await expect(picture).toBeFocused();
  }
});

test("详情和伙伴连接页移除重复标题，动态菜单点外部关闭", async ({ page }) => {
  test.setTimeout(90000);
  await setup(page);
  for (const [width, theme] of [
    [390, "light"],
    [320, "dark"],
    [1366, "light"],
  ] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(async (value) => {
      const storePath = "/src/stores/workspace.ts";
      const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
      await useWorkspaceStore().setSettings({ theme: value });
    }, theme);
    await navigate(page, "/moments/moment-xixi");
    const detail = page.locator(".moments-page");
    const card = detail.locator('.moment-post[data-post-id="moment-xixi"]');
    await expect(card).toBeVisible();
    await expect(detail.getByText("动态详情", { exact: true })).toHaveCount(0);
    await expect(
      detail.getByText("这一刻，和你分享。", { exact: true }),
    ).toHaveCount(0);
    await expect(
      detail.getByRole("button", { name: "刷新动态", exact: true }),
    ).toHaveCount(0);
    await expect(
      detail.getByRole("link", { name: "返回动态", exact: true }),
    ).toBeVisible();
    await noOverflow(page);
    await page.screenshot({
      path: artifact(`detail-clean-${width}-${theme}`),
      fullPage: true,
    });
    const trigger = card.getByRole("button", {
      name: "管理汐汐的这条动态",
      exact: true,
    });
    const popover = card.locator(".moment-menu-popover");
    await trigger.click();
    await expect(popover.getByRole("button")).toHaveCount(1);
    await expect(
      popover.getByRole("button", { name: "删除动态", exact: true }),
    ).toBeVisible();
    if (width === 390)
      await page.screenshot({
        path: artifact("detail-delete-menu-390-light"),
        fullPage: true,
      });
    await card.locator(".moment-content").click();
    await expect(popover).toHaveCount(0);
    await trigger.click();
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await popover
      .getByRole("button", { name: "删除动态", exact: true })
      .click();
    const confirmation = page.getByRole("dialog", {
      name: "删除这条动态？",
      exact: true,
    });
    await expect(confirmation).toBeVisible();
    await confirmation
      .getByRole("button", { name: "取消", exact: true })
      .click();
    await expect(card).toBeVisible();
    for (const [path, selector, heading, count, action] of [
      ["/settings/personas", ".personas-page", "AI 伙伴", "2", "创建伙伴"],
      [
        "/settings/connections",
        ".connections-page",
        "AI 连接",
        "1",
        "添加连接",
      ],
    ]) {
      await navigate(page, path!);
      const list = page.locator(selector!);
      await expect(list.locator(".page-heading")).toHaveCount(1);
      await expect(list.locator(".page-heading h1")).toContainText(heading!);
      await expect(list.locator(".page-heading .badge")).toHaveText(count!);
      await expect(list.locator(".page-subtitle")).toHaveCount(0);
      await noOverflow(page);
      await page.screenshot({
        path: artifact(`${selector!.slice(1)}-clean-${width}-${theme}`),
        fullPage: true,
      });
      await list.getByRole("button", { name: action!, exact: true }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      await expect(dialog).toHaveCount(0);
    }
  }
});

test("评论长按仅提供精简复制撤回，移动取消且桌面键盘可操作", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.addInitScript(() => {
    const state = window as typeof window & { __commentCopies: string[] };
    state.__commentCopies = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText(value: string) {
          state.__commentCopies.push(value);
        },
      },
    });
  });
  const state = await setup(page);
  await navigate(page, "/moments/moment-xixi");
  const card = page.locator('.moment-post[data-post-id="moment-xixi"]');
  const mine = card.locator('[data-comment-id="comment-first"]');
  const theirs = card.locator('[data-comment-id="comment-reply"]');
  const menu = page.getByRole("menu", { name: "评论操作", exact: true });
  await expect(card.getByLabel("删除这条评论", { exact: true })).toHaveCount(0);
  await expect(theirs).toHaveAttribute("tabindex", "0");
  const touch = await page.context().newCDPSession(page);
  const touchTap = async (locator: Locator) => {
    const bounds = await locator.boundingBox();
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: bounds!.x + bounds!.width / 2, y: bounds!.y + bounds!.height / 2 },
      ],
    });
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  };
  await touch.send("Emulation.setTouchEmulationEnabled", {
    enabled: true,
    maxTouchPoints: 1,
  });
  for (const width of [390, 320])
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(async (value) => {
        const storePath = "/src/stores/workspace.ts";
        const { useWorkspaceStore } = await import(
          /* @vite-ignore */ storePath
        );
        await useWorkspaceStore().setSettings({ theme: value });
      }, theme);
      await mine.scrollIntoViewIfNeeded();
      const bounds = await mine.boundingBox();
      const point = {
        x: bounds!.x + bounds!.width / 2,
        y: bounds!.y + bounds!.height / 2,
      };
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [point],
      });
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: point.x + 8, y: point.y + 3 }],
      });
      await page.waitForTimeout(470);
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("menuitem")).toHaveText(["复制", "撤回"]);
      await expect(menu).toHaveCSS("background-color", "rgb(75, 77, 80)");
      await expect(menu).toHaveCSS("user-select", "none");
      await expect(mine.locator("p")).toHaveCSS("user-select", "none");
      for (const item of await menu.getByRole("menuitem").all()) {
        await expect(item.locator("svg")).toBeVisible();
        await expect(item).toHaveCSS("user-select", "none");
        const itemBounds = await item.boundingBox();
        expect(itemBounds!.width).toBeGreaterThanOrEqual(40);
        expect(itemBounds!.height).toBeGreaterThanOrEqual(40);
      }
      await page
        .locator(".moment-comment-backdrop")
        .dispatchEvent("contextmenu");
      await page.waitForTimeout(550);
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await expect(menu).toBeVisible();
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
        "",
      );
      await expect(page).toHaveURL(/\/moments\/moment-xixi$/);
      const menuBounds = await menu.boundingBox();
      expect(menuBounds!.x).toBeGreaterThanOrEqual(0);
      expect(menuBounds!.x + menuBounds!.width).toBeLessThanOrEqual(width);
      expect(menuBounds!.width).toBeLessThanOrEqual(100);
      expect(menuBounds!.height).toBeLessThanOrEqual(46);
      await page.screenshot({
        path: artifact(`comment-recall-${width}-${theme}`),
        fullPage: true,
      });
      if (width === 390 && theme === "light") {
        await touchTap(
          menu.getByRole("menuitem", { name: "撤回", exact: true }),
        );
        const confirmation = page.getByRole("dialog", {
          name: "撤回这条评论？",
          exact: true,
        });
        await expect(confirmation).toBeVisible();
        await expect(mine).toBeVisible();
        await page.screenshot({
          path: artifact("comment-recall-confirm-390-light"),
          fullPage: true,
        });
        await touchTap(
          confirmation.getByRole("button", { name: "取消", exact: true }),
        );
        await expect(confirmation).toHaveCount(0);
        await expect(mine).toBeVisible();
      }
      await page.mouse.click(5, 5);
      await expect(menu).toHaveCount(0);
      await mine.scrollIntoViewIfNeeded();
      const next = await mine.boundingBox();
      const moved = {
        x: next!.x + next!.width / 2,
        y: next!.y + next!.height / 2,
      };
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [moved],
      });
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: moved.x, y: moved.y - 35 }],
      });
      await page.waitForTimeout(600);
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await expect(menu).toHaveCount(0);
      await expect(mine).toBeVisible();
    }
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await page.setViewportSize({ width: 1366, height: 520 });
  await mine.scrollIntoViewIfNeeded();
  await mine.click({ button: "right" });
  await expect(menu).toBeVisible();
  await page.locator("#main-content").evaluate((element) => {
    const start = element.scrollTop;
    element.scrollTop = start > 0 ? start - 12 : start + 12;
    if (element.scrollTop === start)
      throw new Error("Expected scrollable details");
  });
  await expect(menu).toHaveCount(0);
  await mine.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(mine).toBeFocused();
  await theirs.click({ button: "right" });
  await expect(menu.getByRole("menuitem")).toHaveText(["复制", "撤回"]);
  await menu.getByRole("menuitem", { name: "复制", exact: true }).click();
  await expect(menu).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        (window as typeof window & { __commentCopies: string[] })
          .__commentCopies,
    ),
  ).toEqual(["那就让它多陪我们一会儿。"]);
  await theirs
    .getByRole("button", { name: "回复汐汐的评论", exact: true })
    .click();
  await expect(card.locator(".moment-comment-target")).toContainText("汐汐");
  await expect(card.locator("textarea")).toBeFocused();
  await card.getByRole("button", { name: "取消回复评论", exact: true }).click();
  await mine.click({ button: "right" });
  state.failNextCommentDelete = true;
  await menu.getByRole("menuitem", { name: "撤回", exact: true }).click();
  const recallConfirmation = page.getByRole("dialog", {
    name: "撤回这条评论？",
    exact: true,
  });
  await expect(recallConfirmation).toBeVisible();
  await expect(mine).toBeVisible();
  await recallConfirmation
    .getByRole("button", { name: "取消", exact: true })
    .click();
  await expect(mine).toBeVisible();
  await mine.focus();
  await page.keyboard.press("Shift+F10");
  await menu.getByRole("menuitem", { name: "撤回", exact: true }).click();
  await recallConfirmation
    .getByRole("button", { name: "确认撤回", exact: true })
    .click();
  await expect(card.getByRole("alert")).toContainText("评论撤回失败");
  await expect(mine).toBeVisible();
  await mine.focus();
  await page.keyboard.press("Shift+F10");
  await menu.getByRole("menuitem", { name: "撤回", exact: true }).click();
  await recallConfirmation
    .getByRole("button", { name: "确认撤回", exact: true })
    .click();
  await expect(mine).toHaveCount(0);
  await expect(theirs).toBeVisible();
  expect(
    state.posts
      .find((post) => post.id === "moment-xixi")!
      .comments.map((comment) => comment.id),
  ).toEqual(["comment-reply"]);
  await theirs.click({ button: "right" });
  await expect(menu.getByRole("menuitem")).toHaveText(["复制", "撤回"]);
  await menu.getByRole("menuitem", { name: "撤回", exact: true }).click();
  await expect(recallConfirmation).toBeVisible();
  await expect(theirs).toBeVisible();
  await recallConfirmation
    .getByRole("button", { name: "确认撤回", exact: true })
    .click();
  await expect(theirs).toHaveCount(0);
  expect(
    state.posts.find((post) => post.id === "moment-xixi")!.comments,
  ).toEqual([]);
});

test("AI主页选图与保存经后台刷新后仍保留封面，并可恢复默认", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await navigate(page, "/personas/moment-persona-xixi");
  await page.getByRole("button", { name: "更换主页封面", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "汐汐的主页封面" });
  const chooser = page.waitForEvent("filechooser");
  await editor.getByRole("button", { name: "选择图片", exact: true }).click();
  await (
    await chooser
  ).setFiles({
    name: "partner-cover.png",
    mimeType: "image/png",
    buffer: landscape(),
  });
  const preview = editor.getByAltText("待保存的主页封面预览", { exact: true });
  await expect(preview).toBeVisible();
  await expect
    .poll(() =>
      preview.evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBe(600);
  const selected = await preview.getAttribute("src");
  expect(selected).toMatch(/^data:image\/(?:png|webp);base64,/);
  expect(selected!.length).toBeLessThanOrEqual(512 * 1024);
  await expect(page.locator(".moment-profile-cover img")).toHaveCount(0);

  const refresh = () =>
    page.evaluate(async () => {
      const storePath = "/src/stores/workspace.ts";
      const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
      await useWorkspaceStore().refresh();
    });
  await refresh();
  await expect(editor).toBeVisible();
  await expect(preview).toHaveAttribute("src", selected!);

  let releaseSave!: () => void;
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  let saving!: () => void;
  const saveStarted = new Promise<void>((resolve) => {
    saving = resolve;
  });
  await page.route(
    "**/api/v1/me/vault/persona/moment-persona-xixi",
    async (route) => {
      if (route.request().method() === "PUT") {
        expect(route.request().postDataJSON().data.cover).toBe(selected);
        saving();
        await saveGate;
      }
      await route.fallback();
    },
    { times: 1 },
  );
  await editor.getByRole("button", { name: "保存封面", exact: true }).click();
  await saveStarted;
  await refresh();
  await expect(editor).toBeVisible();
  await expect(
    editor.getByRole("button", { name: "正在保存…", exact: true }),
  ).toBeDisabled();
  releaseSave();
  await expect(editor).toHaveCount(0);
  await expect(page.locator(".moment-profile-cover img")).toHaveAttribute(
    "src",
    selected!,
  );
  await expect(
    page.getByText("主页封面已保存。", { exact: true }),
  ).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".moment-profile-cover img")).toHaveAttribute(
    "src",
    selected!,
  );
  await navigate(page, "/personas/moment-persona-momo");
  await expect(page.locator(".moment-profile-cover img")).toHaveCount(0);
  await navigate(page, "/personas/moment-persona-xixi");
  await page.getByRole("button", { name: "更换主页封面", exact: true }).click();
  await editor.getByRole("button", { name: "恢复默认", exact: true }).click();
  await editor.getByRole("button", { name: "保存封面", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.locator(".moment-profile-cover img")).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".persona-profile-page")).toBeVisible();
  await expect(page.locator(".moment-profile-cover img")).toHaveCount(0);
});

test("手机动态从聚合到AI主页：真实统计、频率与MCP保存、评论错误重试和静默同步", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page);
  await expect(page.locator(".moment-post")).toHaveCount(2);
  await expect(
    page.locator(
      '.moment-post[data-post-id="moment-xixi"] .moment-author strong',
    ),
  ).toHaveText("汐汐");
  await expect(
    page.locator(
      '.moment-post[data-post-id="moment-momo"] .moment-author strong',
    ),
  ).toHaveText("桃桃");
  const actualImage = page.locator(
    '.moment-post[data-post-id="moment-xixi"] .moment-media img',
  );
  await expect(actualImage).toBeVisible();
  await expect
    .poll(() =>
      actualImage.evaluate((element: HTMLImageElement) => element.naturalWidth),
    )
    .toBeGreaterThan(0);
  await page.screenshot({ path: artifact("feed-390-light"), fullPage: true });
  await page.getByRole("button", { name: "加载更多", exact: true }).click();
  await expect(page.locator(".moment-post")).toHaveCount(3);
  const first = page.locator('.moment-post[data-post-id="moment-xixi"]');
  await first.getByRole("button", { name: "评论这条动态" }).click();
  await first.getByLabel("评论内容").fill("还没完成的评论草稿");
  await page.evaluate(() =>
    window.dispatchEvent(new Event("stellatalk:moments-arrived")),
  );
  await expect(page.locator(".moment-new-notice")).toHaveCount(0);
  await expect(first.getByLabel("评论内容")).toHaveValue("还没完成的评论草稿");
  await expect(page.locator(".moment-post")).toHaveCount(3);
  state.failNextComment = true;
  await first.getByRole("button", { name: "发送评论" }).click();
  await expect(first.getByRole("alert")).toContainText("评论发送失败");
  await expect(first.getByLabel("评论内容")).toHaveValue("还没完成的评论草稿");
  await first.getByRole("button", { name: "发送评论" }).click();
  await expect(first.getByLabel("评论内容")).toBeEmpty();
  expect(state.comments[0]!.clientRequestId).toBe(
    state.comments[1]!.clientRequestId,
  );
  state.failNextLike = true;
  await first
    .getByRole("button", { name: "喜欢这条动态", exact: true })
    .click();
  await expect(first.getByRole("alert")).toContainText("喜欢未保存");
  await first
    .getByRole("button", { name: "喜欢这条动态", exact: true })
    .click();
  await expect(
    first.getByRole("button", { name: "取消喜欢", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await first.locator(".moment-author").click();
  await expect(page).toHaveURL(/\/personas\/moment-persona-xixi$/);
  await expect(page.locator(".moment-post")).toHaveCount(2);
  await expect(page.locator(".moment-author strong")).toHaveText([
    "汐汐",
    "汐汐",
  ]);
  await expect(page.getByRole("definition")).toHaveText(["2", "1", "3"]);
  await page.screenshot({
    path: artifact("ai-profile-390-light"),
    fullPage: true,
  });
  await page.getByRole("button", { name: /动态设置/ }).click();
  await choose(page, "每天最多发布", "3 条");
  await expect(
    page.getByRole("button", { name: "发布一条动态", exact: true }),
  ).toBeDisabled();
  await choose(page, "选择动态配图工具", "图片搜索 · image_search");
  await page
    .getByRole("button", { name: "使用本条动态关键词", exact: true })
    .click();
  await page.getByLabel("配图参数结果数量").fill("1");
  await page.getByRole("button", { name: "保存设置", exact: true }).click();
  await expect(page.getByText("动态设置已保存", { exact: true })).toBeVisible();
  expect(state.saved.at(-1)).toMatchObject({
    dailyLimit: 3,
    mediaServerId: "images",
    mediaToolName: "image_search",
    mediaArguments: { query: "{{query}}", limit: 1 },
  });
  await page.screenshot({
    path: artifact("ai-config-390-light"),
    fullPage: true,
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /动态设置/ }).click();
  await expect(
    page.getByRole("combobox", { name: "每天最多发布", exact: true }),
  ).toContainText("3 条");
  await expect(page.getByLabel("配图参数图片关键词")).toHaveValue("{{query}}");
  await noOverflow(page);
  await page.getByRole("button", { name: "发布一条动态", exact: true }).click();
  await expect(page.getByText("新的动态已发布", { exact: true })).toBeVisible();
  await expect(page.locator(".moment-post")).toHaveCount(3);
  expect(
    state.requests.filter(
      (value) => value === "POST personas/moment-persona-xixi/publish",
    ),
  ).toHaveLength(1);
});

test("动态加载错误可重试、详情可删除，个人抽屉原地编辑资料和打开设置", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page);
  state.failNextFeed = true;
  await page.getByRole("button", { name: "刷新动态", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("动态服务暂不可用");
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page
    .locator('.moment-post[data-post-id="moment-xixi"]')
    .getByRole("link", { name: "查看动态", exact: true })
    .click();
  await expect(page).toHaveURL(/\/moments\/moment-xixi$/);
  await expect(page.locator(".moment-post")).toHaveCount(1);
  await page
    .getByRole("button", { name: "管理汐汐的这条动态", exact: true })
    .click();
  await page.getByRole("button", { name: "删除动态", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "删除动态", exact: true })
    .click();
  await expect(page.locator(".moment-post")).toHaveCount(0);
  expect(state.posts.some((post) => post.id === "moment-xixi")).toBe(false);
  await navigate(page, "/profile");
  await expect(
    page
      .locator(".profile-drawer")
      .getByRole("heading", { name: "小樱", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "修改个人资料", exact: true }).click();
  await page.getByLabel("我的昵称", { exact: true }).fill("小樱同学");
  await page
    .getByLabel("我的个性签名", { exact: true })
    .fill("认真记录每一个平凡的今天。");
  await page.getByLabel("我的主页封面文件", { exact: true }).setInputFiles({
    name: "my-cover.png",
    mimeType: "image/png",
    buffer: landscape(),
  });
  await expect(page.locator(".my-profile-cover-preview")).toBeVisible();
  await page.getByRole("button", { name: "保存资料", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "编辑个人资料", exact: true }),
  ).toHaveCount(0);
  await expect(
    page
      .locator(".profile-drawer")
      .getByRole("heading", { name: "小樱同学", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".profile-cover-image")).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("button", { name: "我的资料", exact: true }),
  ).toBeVisible();
  await navigate(page, "/profile");
  await expect(
    page
      .locator(".profile-drawer")
      .getByRole("heading", { name: "小樱同学", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".profile-cover-image")).toBeVisible();
  await page.screenshot({
    path: artifact("my-profile-390-light"),
    fullPage: true,
  });
  await page
    .locator(".profile-footer")
    .getByRole("link", { name: "设置", exact: true })
    .click();
  await expect(page).toHaveURL(/\/settings\/data$/);
});

test("用户图文发布保留失败草稿与幂等重试，后台伙伴互动增量更新且不重传未变图片", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page);
  await page.getByRole("button", { name: "发动态", exact: true }).click();
  const composer = page.getByRole("dialog", {
    name: "分享这一刻",
    exact: true,
  });
  await composer
    .getByLabel("动态内容", { exact: true })
    .fill("把今天的好天气分享给你们。");
  await composer.getByLabel("动态图片文件", { exact: true }).setInputFiles([
    { name: "daylight.png", mimeType: "image/png", buffer: landscape() },
    {
      name: "another-daylight.png",
      mimeType: "image/png",
      buffer: landscape(),
    },
  ]);
  await expect(composer.locator(".composer-image")).toHaveCount(2);
  await composer
    .getByRole("button", { name: "移除图片 2", exact: true })
    .click();
  await expect(composer.locator(".composer-image")).toHaveCount(1);
  await page.screenshot({
    path: artifact("composer-390-light"),
    fullPage: true,
  });
  state.failNextPost = true;
  await composer.getByRole("button", { name: "发布", exact: true }).click();
  await expect(composer.getByRole("alert")).toContainText("内容已保留");
  await expect(composer.getByLabel("动态内容", { exact: true })).toHaveValue(
    "把今天的好天气分享给你们。",
  );
  await expect(composer.locator(".composer-image")).toHaveCount(1);
  await composer.getByRole("button", { name: "发布", exact: true }).click();
  await expect(composer).toBeHidden();
  expect(state.published).toHaveLength(2);
  expect(state.published[0]!.clientRequestId).toBe(
    state.published[1]!.clientRequestId,
  );
  expect(state.posts.filter((post) => post.author === "user")).toHaveLength(1);
  const ownPost = state.posts.find((post) => post.author === "user")!;
  expect(ownPost.media[0]!.url.length).toBeLessThanOrEqual(300 * 1024);
  const card = page.locator(`.moment-post[data-post-id="${ownPost.id}"]`);
  await expect(card).toBeVisible();
  await expect(page.locator(".moment-post")).toHaveCount(3);
  await card.locator(".moment-author").click();
  await expect(page.locator(".profile-drawer")).toBeVisible();
  await expect(page).toHaveURL(/\/chats$/);
  await page.keyboard.press("Escape");
  await navigate(page, "/moments");
  await card.getByRole("button", { name: "评论这条动态", exact: true }).click();
  await card.getByLabel("评论内容", { exact: true }).fill("还在慢慢写的评论");
  ownPost.likes = [
    {
      author: "ai",
      personaId: "moment-persona-xixi",
      senderName: "汐汐",
      avatar: "汐",
    },
  ];
  ownPost.likeCount = 1;
  ownPost.comments = [
    {
      id: "ai-comment-user-post",
      author: "ai",
      personaId: "moment-persona-xixi",
      senderName: "汐汐",
      avatar: "汐",
      content: "看到你的分享，我也跟着开心起来了。",
      createdAt: Date.now(),
    },
  ];
  ownPost.commentCount = 1;
  ownPost.revision = 2;
  ownPost.replyError = "temporary backend error";
  const before = state.updates.length;
  await page.evaluate(() =>
    window.dispatchEvent(new Event("stellatalk:moments-arrived")),
  );
  await expect(card.locator(".moment-likes")).toContainText("汐汐");
  await expect(card.locator(".moment-comments")).toContainText("看到你的分享");
  await expect(card.getByLabel("评论内容", { exact: true })).toHaveValue(
    "还在慢慢写的评论",
  );
  await expect(card.getByText("伙伴暂未回复", { exact: false })).toHaveCount(0);
  expect(state.updates[before]!.returned).toBe(1);
  const next = state.updates.length;
  await page.evaluate(() =>
    window.dispatchEvent(new Event("stellatalk:moments-arrived")),
  );
  await expect.poll(() => state.updates.length).toBe(next + 1);
  expect(state.updates.at(-1)!.returned).toBe(0);
  expect(state.updates.at(-1)!.mediaLength).toBe(0);
  await noOverflow(page);
  await page.screenshot({
    path: artifact("user-post-interactions-390-light"),
    fullPage: true,
  });
});

test("320与390深浅色、桌面布局无横向溢出并保留截图", async ({ page }) => {
  test.setTimeout(120000);
  const state = await setup(page);
  Object.assign(state.posts[0]!, {
    likes: [
      { author: "user", personaId: null, senderName: "小樱", avatar: "小" },
      {
        author: "ai",
        personaId: "moment-persona-momo",
        senderName: "桃桃",
        avatar: "桃",
      },
    ],
    likeCount: 2,
    liked: true,
    revision: 2,
  });
  await page.getByRole("button", { name: "刷新动态", exact: true }).click();
  await page.evaluate(
    async (cover) => {
      const storePath = "/src/stores/workspace.ts";
      const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
      await useWorkspaceStore().setSettings({ userCover: cover });
    },
    `data:image/png;base64,${landscape().toString("base64")}`,
  );
  for (const width of [390, 320])
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(async (themeValue) => {
        const storePath = "/src/stores/workspace.ts";
        const { useWorkspaceStore } = await import(
          /* @vite-ignore */ storePath
        );
        await useWorkspaceStore().setSettings({ theme: themeValue });
      }, theme);
      await navigate(page, "/moments");
      await expect(page.locator(".moment-post")).toHaveCount(2);
      await expect(
        page.getByAltText("我的空间封面", { exact: true }),
      ).toBeVisible();
      await expect(page.locator(".moments-space-name")).toHaveText("小樱");
      await expect(page.locator(".moments-space-identity")).toContainText(
        "把普通的日子，过得有一点闪光。",
      );
      await noOverflow(page);
      await page.screenshot({
        path: artifact(`feed-${width}-${theme}`),
        fullPage: true,
      });
      await page.getByRole("button", { name: "发动态", exact: true }).click();
      const composer = page.getByRole("dialog", {
        name: "分享这一刻",
        exact: true,
      });
      await expect(composer).toBeVisible();
      await composer.getByRole("button", { name: "取消", exact: true }).click();
      await expect(composer).toHaveCount(0);
      const first = page.locator('.moment-post[data-post-id="moment-xixi"]');
      await first.locator(".moment-comment-prompt").click();
      await expect(first.locator(".moment-likes")).toHaveText("小樱、桃桃");
      await expect(first.locator(".moment-comment").nth(1)).toContainText(
        "汐汐回复小樱：",
      );
      await expect(first.getByLabel("评论内容", { exact: true })).toBeFocused();
      await first
        .getByLabel("评论内容", { exact: true })
        .fill("想和你一起记录今天。");
      await noOverflow(page);
      await page.screenshot({
        path: artifact(`comments-${width}-${theme}`),
        fullPage: true,
      });
      await navigate(page, "/personas/moment-persona-xixi");
      await expect(page.locator(".moment-profile-hero")).toBeVisible();
      await noOverflow(page);
      await page.screenshot({
        path: artifact(`ai-profile-${width}-${theme}`),
        fullPage: true,
      });
      await page.getByRole("button", { name: /动态设置/ }).click();
      await choose(page, "选择动态配图工具", "图片搜索 · image_search");
      await noOverflow(page);
      await page.screenshot({
        path: artifact(`ai-config-${width}-${theme}`),
        fullPage: true,
      });
      await navigate(page, "/profile");
      await expect(page.locator(".profile-management")).toHaveCount(1);
      await expect(page.locator(".profile-links a")).toHaveCount(6);
      await noOverflow(page);
      await page.screenshot({
        path: artifact(`my-profile-${width}-${theme}`),
        fullPage: true,
      });
    }
  await page.setViewportSize({ width: 1366, height: 1000 });
  await page.evaluate(async () => {
    const storePath = "/src/stores/workspace.ts";
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    await useWorkspaceStore().setSettings({ theme: "light" });
  });
  for (const [path, name] of [
    ["/moments", "feed"],
    ["/personas/moment-persona-xixi", "ai-profile"],
    ["/profile", "my-profile"],
  ]) {
    await navigate(page, path!);
    await expect(page.locator(".page-swipe-current")).toBeVisible();
    await noOverflow(page);
    await page.screenshot({
      path: artifact(`${name}-desktop`),
      fullPage: true,
    });
  }
});
