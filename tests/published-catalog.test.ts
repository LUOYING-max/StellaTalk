import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { personalities } from "../src/data/personalities";
import { createCustomTheme } from "../src/core/themes";
import {
  publishedPersonalities,
  publishedThemes,
  refreshPublishedCatalog,
  validatePublishedCatalog,
} from "../src/core/catalog";

afterEach(() => {
  vi.unstubAllGlobals();
  publishedPersonalities.value = personalities;
  publishedThemes.value = [];
});
describe("管理员公共性格与主题目录", () => {
  it("服务器内置性格与离线客户端原文完全一致", () => {
    expect(
      JSON.parse(
        readFileSync(
          "backend/src/main/resources/catalog/builtin-personalities.json",
          "utf8",
        ),
      ),
    ).toEqual(personalities);
  });
  it("接受新性格与空目录，下架内置后不混回离线数据", async () => {
    const custom = {
      ...personalities[0]!,
      id: "personality-test",
      name: "公开新性格",
    };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ version: 1, items: [custom] })),
        ),
    );
    await refreshPublishedCatalog("personalities");
    expect(publishedPersonalities.value).toEqual([custom]);
    expect(
      validatePublishedCatalog("personalities", { version: 1, items: [] }),
    ).toEqual([]);
  });
  it("失败与取消保留已加载目录，重试才能替换", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("{}", { status: 503 })),
    );
    await expect(refreshPublishedCatalog("personalities")).rejects.toThrow();
    expect(publishedPersonalities.value).toEqual(personalities);
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ version: 1, items: [] })),
        ),
    );
    await expect(
      refreshPublishedCatalog("personalities", controller.signal),
    ).rejects.toThrow();
    expect(publishedPersonalities.value).toEqual(personalities);
  });
  it("拒绝重复ID、危险主题颜色、畸形性格和不支持的版本", () => {
    const theme = createCustomTheme();
    expect(
      validatePublishedCatalog("themes", { version: 1, items: [theme] }),
    ).toEqual([theme]);
    for (const value of [
      { version: 2, items: [] },
      { version: 1, items: [theme, theme] },
      {
        version: 1,
        items: [
          {
            ...theme,
            colors: { ...theme.colors, accent: "url(javascript:alert(1))" },
          },
        ],
      },
    ])
      expect(() => validatePublishedCatalog("themes", value)).toThrow();
    for (const changes of [
      { systemPrompt: "" },
      { temperature: 3 },
      { audience: "other" },
      { category: "unknown" },
    ])
      expect(() =>
        validatePublishedCatalog("personalities", {
          version: 1,
          items: [{ ...personalities[0], ...changes }],
        }),
      ).toThrow();
  });
});
