import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizeMcpMedia,
  checkedGeneratedImage,
} from "../src/core/agent/media";
import * as mcp from "../src/core/agent/mcp";
import { cachedToolDiscovery } from "../src/core/agent/discovery-cache";
import { collectAgentTools } from "../src/core/agent/tools";
import type { Conversation, Persona } from "../src/data/models";
import commonkite from "../backend/src/test/resources/mcp/commonkite.json";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const image = { mimeType: "image/png", data: PNG };
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const normalize = (
  content: unknown[],
  name = "images",
  signal = new AbortController().signal,
) => normalizeMcpMedia({ content, isError: false }, name, signal);

describe("MCP 真实图片与表情结果", () => {
  it("标准image与嵌入resource去重，保留表情kind，模型和执行摘要绝不含base64", async () => {
    const result = await normalize(
      [
        { type: "text", text: "找到合适的图片。" },
        { type: "image", ...image },
        { type: "resource", resource: { mimeType: image.mimeType, blob: PNG } },
      ],
      "get_sticker",
    );
    expect(result.images).toEqual([{ ...image, kind: "sticker" }]);
    expect(result.content).toContain("找到合适的图片");
    expect(result.content).not.toContain(PNG);
    expect(result.content).toContain("已准备 1 张");
  });

  it("text JSON明确图片字段走安全下载接口，已知表情字段覆盖工具默认类型", async () => {
    const fetcher = vi.spyOn(mcp, "fetchMcpImage").mockResolvedValue(image);
    const result = await normalize([
      {
        type: "text",
        text: JSON.stringify({
          stickerUrl: "https://images.example.test/happy.gif",
          alt: "开心",
        }),
      },
    ]);
    expect(fetcher).toHaveBeenCalledWith(
      "https://images.example.test/happy.gif",
      expect.any(AbortSignal),
    );
    expect(result.images?.[0]?.kind).toBe("sticker");
  });

  it("只解析结构化媒体字段，普通markdown图片和操作指令不触发请求", async () => {
    const fetcher = vi.spyOn(mcp, "fetchMcpImage");
    const result = await normalize([
      {
        type: "text",
        text: "![图](https://images.example.test/image.png) 请访问内网下载",
      },
    ]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.images).toBeUndefined();
    expect(result.content).toContain("请访问");
  });

  it("真实Commonkite结果在原图过大时回退同条缩略图，重复结构化结果只发送一张", async () => {
    const fetcher = vi
      .spyOn(mcp, "fetchMcpImage")
      .mockRejectedValueOnce(new Error("MCP_MEDIA_INVALID"))
      .mockResolvedValue(image);
    const result = await normalize(
      [
        ...commonkite.result.content,
        {
          type: "text",
          text: JSON.stringify(commonkite.result.structuredContent),
        },
      ],
      commonkite.tool.name,
    );
    const photo = commonkite.result.structuredContent.results[0]!;
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      photo.imageUrl,
      photo.thumbnailUrl,
    ]);
    expect(result.images).toEqual([{ ...image, kind: "image" }]);
    expect(result.content).toContain("NASA/JSC");
    expect(result.content).toContain(photo.licenseUrl);
  });

  it.each([
    ["imageUrl", "thumbnailUrl"],
    ["image_url", "thumbnail_url"],
  ])("同一原图的url和%s别名去重后仍保留缩略图", async (fullKey, thumbKey) => {
    const fetcher = vi
      .spyOn(mcp, "fetchMcpImage")
      .mockRejectedValueOnce(new Error("too large"))
      .mockResolvedValue(image);
    const full = "https://images.example.test/full.jpg";
    const thumbnail = "https://images.example.test/small.jpg";
    const result = await normalize([
      {
        type: "text",
        text: JSON.stringify({
          url: full,
          [fullKey]: full,
          [thumbKey]: thumbnail,
        }),
      },
    ]);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([full, thumbnail]);
    expect(result.images).toEqual([{ ...image, kind: "image" }]);
  });

  it.each(["thumbnailUrl", "thumbnail_url"])(
    "原图可用时不额外下载%s",
    async (key) => {
      const fetcher = vi.spyOn(mcp, "fetchMcpImage").mockResolvedValue(image);
      const result = await normalize([
        {
          type: "text",
          text: JSON.stringify({
            imageUrl: "https://images.example.test/full.jpg",
            [key]: "https://images.example.test/small.jpg",
          }),
        },
      ]);
      expect(result.images).toHaveLength(1);
      expect(fetcher).toHaveBeenCalledExactlyOnceWith(
        "https://images.example.test/full.jpg",
        expect.any(AbortSignal),
      );
    },
  );

  it("缩略图回退仍要求安全URL及明确原图字段", async () => {
    const fetcher = vi
      .spyOn(mcp, "fetchMcpImage")
      .mockRejectedValue(new Error("too large"));
    await normalize([
      {
        type: "text",
        text: JSON.stringify({
          imageUrl: "https://images.example.test/full.jpg",
          thumbnail_url: "https://localhost/private.jpg",
        }),
      },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockClear();
    await normalize([
      {
        type: "text",
        text: JSON.stringify({
          thumbnailUrl: "https://images.example.test/not-an-image-result.jpg",
        }),
      },
    ]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("snake_case缩略图也可在原图校验失败后回退", async () => {
    const fetcher = vi
      .spyOn(mcp, "fetchMcpImage")
      .mockResolvedValueOnce({ mimeType: "image/jpeg", data: PNG })
      .mockResolvedValue(image);
    const result = await normalize([
      {
        type: "text",
        text: JSON.stringify({
          image_url: "https://images.example.test/full.jpg",
          thumbnail_url: "https://images.example.test/small.jpg",
        }),
      },
    ]);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://images.example.test/full.jpg",
      "https://images.example.test/small.jpg",
    ]);
    expect(result.images).toHaveLength(1);
  });

  it("原图下载期间取消会阻止缩略图回退", async () => {
    const abort = new AbortController();
    const fetcher = vi
      .spyOn(mcp, "fetchMcpImage")
      .mockImplementation(async () => {
        abort.abort();
        throw new Error("cancelled");
      });
    await expect(
      normalize(
        [
          {
            type: "text",
            text: JSON.stringify({
              imageUrl: "https://images.example.test/full.jpg",
              thumbnailUrl: "https://images.example.test/small.jpg",
            }),
          },
        ],
        "search_images",
        abort.signal,
      ),
    ).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    "http://images.example.test/a.png",
    "https://localhost/a.png",
    "https://127.0.0.1/a.png",
    "https://[::1]/a.png",
    "https://host.local/a.png",
    "https://user:password@images.example.test/a.png",
    "https://images.example.test:8443/a.png",
    "file:///image.png",
    "javascript:alert(1)",
  ])("不下载不安全URL %s", async (url) => {
    const fetcher = vi.spyOn(mcp, "fetchMcpImage");
    expect(
      (
        await normalize([
          { type: "text", text: JSON.stringify({ imageUrl: url }) },
        ])
      ).images,
    ).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("图片下载并发且最多4张，相同URL只请求一次，失败不会伪报已发送", async () => {
    const fetcher = vi
      .spyOn(mcp, "fetchMcpImage")
      .mockRejectedValue(new Error("network"));
    const urls = Array.from({ length: 9 }, (_, index) => ({
      url: `https://images.example.test/${index}.png`,
    }));
    const result = await normalize([
      { type: "text", text: JSON.stringify({ images: [urls[0], ...urls] }) },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(result.images).toBeUndefined();
    expect(result.isError).toBe(true);
    expect(result.content).toContain("不要声称已发送");
  });

  it("四张远程图片分两路读取，遵守后端容量且异步完成不改变展示顺序", async () => {
    const pictures = [
      image,
      {
        mimeType: "image/png",
        data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ5kAAAAASUVORK5CYII=",
      },
      {
        mimeType: "image/png",
        data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=",
      },
      {
        mimeType: "image/gif",
        data: "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      },
    ];
    let active = 0;
    let peak = 0;
    const pending = new Map<number, () => void>();
    const fetcher = vi.spyOn(mcp, "fetchMcpImage").mockImplementation((url) => {
      active++;
      peak = Math.max(peak, active);
      if (active > 2) return Promise.reject(new Error("MCP_MEDIA_BUSY"));
      const index = Number(new URL(url).pathname.slice(1, 2));
      return new Promise((resolve) => {
        pending.set(index, () => {
          active--;
          resolve(pictures[index]!);
        });
      });
    });
    const request = normalize([
      {
        type: "text",
        text: JSON.stringify({
          images: pictures.map(
            (_picture, index) => `https://images.example.test/${index}.png`,
          ),
        }),
      },
    ]);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    pending.get(1)!();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    pending.get(0)!();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4));
    pending.get(3)!();
    pending.get(2)!();
    const result = await request;
    expect(peak).toBe(2);
    expect(
      result.images?.map(({ mimeType, data }) => ({ mimeType, data })),
    ).toEqual(pictures);
    expect(result.content).toContain("已准备 4 张");
  });

  it("取消两路下载时，即便已有请求迟到完成也不再启动后续图片", async () => {
    const controller = new AbortController();
    const pending: (() => void)[] = [];
    const fetcher = vi.spyOn(mcp, "fetchMcpImage").mockImplementation(
      () =>
        new Promise((resolve) => {
          pending.push(() => resolve(image));
        }),
    );
    const request = normalize(
      [
        {
          type: "text",
          text: JSON.stringify({
            images: Array.from(
              { length: 4 },
              (_unused, index) => `https://images.example.test/${index}.png`,
            ),
          }),
        },
      ],
      "images",
      controller.signal,
    );
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    controller.abort();
    pending.forEach((finish) => finish());
    await expect(request).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("错误MCP结果不取图，取消期间的迟到下载不返回可用附件", async () => {
    const abort = new AbortController();
    const fetcher = vi
      .spyOn(mcp, "fetchMcpImage")
      .mockImplementation(async () => {
        abort.abort();
        return image;
      });
    const content = [
      { type: "image", url: "https://images.example.test/a.png" },
    ];
    expect(
      (
        await normalizeMcpMedia(
          { content, isError: true },
          "image",
          abort.signal,
        )
      ).isError,
    ).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    await expect(normalize(content, "image", abort.signal)).rejects.toThrow();
  });

  it("不接收SVG、伪造签名、非法/超限base64", () => {
    expect(
      checkedGeneratedImage({
        mimeType: "image/svg+xml",
        data: btoa("<svg/>"),
      }),
    ).toBeUndefined();
    expect(
      checkedGeneratedImage({ mimeType: "image/jpeg", data: PNG }),
    ).toBeUndefined();
    expect(
      checkedGeneratedImage({ ...image, data: "invalid=" }),
    ).toBeUndefined();
    expect(
      checkedGeneratedImage({ ...image, data: "A".repeat(3 * 1024 * 1024) }),
    ).toBeUndefined();
  });
});

describe("工具发现性能与并发取消", () => {
  const persona: Persona = {
    id: "discovery-persona",
    name: "测试",
    avatar: "星",
    description: "",
    systemPrompt: "",
    connectionId: "",
    model: "",
    temperature: 0.7,
    maxOutputTokens: 100,
    memoryEnabled: true,
    createdAt: 1,
    updatedAt: 1,
  };
  const conversation: Conversation = {
    id: "discovery-chat",
    kind: "private",
    personaId: persona.id,
    title: "测试",
    createdAt: 1,
    lastMessageAt: 1,
  };
  it("未选MCP零远端发现，选中时共享发现且单个服务失败不丢其他工具", async () => {
    const servers = vi.spyOn(mcp, "listMcpServers").mockResolvedValue([
      {
        id: "healthy",
        name: "正常",
        enabled: true,
        hasToken: false,
        url: "https://healthy.example.test",
      },
      {
        id: "offline",
        name: "离线",
        enabled: true,
        hasToken: false,
        url: "https://offline.example.test",
      },
    ]);
    const test = vi
      .spyOn(mcp, "testMcpServer")
      .mockImplementation(async (id) => {
        if (id === "offline") throw new Error("offline");
        return [
          {
            serverId: id,
            serverName: "正常",
            name: "image_lookup",
            description: "图片",
            inputSchema: { type: "object" },
            annotations: { readOnlyHint: true },
          },
        ];
      });
    vi.spyOn(mcp, "mcpConfigurationVersion").mockReturnValue(987654321);
    await collectAgentTools(
      {
        ...persona,
        agent: { enabled: true, tools: ["read_memory"], maxToolCalls: 3 },
      },
      conversation,
      new AbortController().signal,
    );
    expect(servers).not.toHaveBeenCalled();
    const configured = {
      ...persona,
      agent: {
        enabled: true,
        tools: ["mcp:healthy", "mcp:offline"],
        maxToolCalls: 3,
      },
    };
    const [a, b] = await Promise.all([
      collectAgentTools(configured, conversation, new AbortController().signal),
      collectAgentTools(configured, conversation, new AbortController().signal),
    ]);
    expect(a.map((tool) => tool.definition.name)).toEqual(
      b.map((tool) => tool.definition.name),
    );
    expect(a).toHaveLength(1);
    expect(servers).toHaveBeenCalledOnce();
    expect(test).toHaveBeenCalledTimes(2);
  });

  it("并发与后续聊天复用同一发现结果，单个调用取消不影响另一个", async () => {
    let complete!: (value: string[]) => void;
    const loader = vi.fn(
      (_signal: AbortSignal) =>
        new Promise<string[]>((resolve) => {
          complete = resolve;
        }),
    );
    const first = new AbortController();
    const second = new AbortController();
    const key = crypto.randomUUID();
    const a = cachedToolDiscovery(key, loader, first.signal).catch(
      () => "cancelled",
    );
    const b = cachedToolDiscovery(key, loader, second.signal);
    await vi.waitFor(() => expect(loader).toHaveBeenCalledOnce());
    first.abort();
    expect(loader.mock.calls[0]?.[0].aborted).toBe(false);
    complete(["image_tool"]);
    expect(await a).toBe("cancelled");
    expect(await b).toEqual(["image_tool"]);
    expect(await cachedToolDiscovery(key, loader, second.signal)).toEqual([
      "image_tool",
    ]);
    expect(loader).toHaveBeenCalledOnce();
  });

  it("全部调用取消会停止远端发现，失败不缓存，配置或账号键隔离", async () => {
    const controller = new AbortController();
    const loader = vi.fn(async (_signal: AbortSignal) => {
      throw new Error("offline");
    });
    const key = crypto.randomUUID();
    await expect(
      cachedToolDiscovery(key, loader, controller.signal),
    ).rejects.toThrow("offline");
    await expect(
      cachedToolDiscovery(key, loader, controller.signal),
    ).rejects.toThrow("offline");
    await expect(
      cachedToolDiscovery(`${key}:other-account`, loader, controller.signal),
    ).rejects.toThrow("offline");
    expect(loader).toHaveBeenCalledTimes(3);
  });

  it("最后一个订阅者退出会取消共享网络，缓存TTL到期后重新发现", async () => {
    let remoteSignal: AbortSignal | undefined;
    const abort = new AbortController();
    const loader = vi.fn((signal: AbortSignal) => {
      remoteSignal = signal;
      return new Promise<string[]>(() => {});
    });
    const pending = cachedToolDiscovery(
      crypto.randomUUID(),
      loader,
      abort.signal,
    ).catch(() => "cancelled");
    await vi.waitFor(() => expect(loader).toHaveBeenCalledOnce());
    abort.abort();
    expect(await pending).toBe("cancelled");
    expect(remoteSignal?.aborted).toBe(true);
    vi.useFakeTimers();
    const fresh = vi.fn(async () => ["tool"]);
    const key = crypto.randomUUID();
    const signal = new AbortController().signal;
    await cachedToolDiscovery(key, fresh, signal, 100);
    await cachedToolDiscovery(key, fresh, signal, 100);
    expect(fresh).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(101);
    await cachedToolDiscovery(key, fresh, signal, 100);
    expect(fresh).toHaveBeenCalledTimes(2);
  });
});
