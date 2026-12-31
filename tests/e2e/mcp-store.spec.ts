import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { MCP_CATALOG } from "../../src/core/agent/mcp-catalog";
import { mockWorkspaceAccount } from "./workspace-account";

interface Server {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  hasToken: boolean;
}
async function noHorizontalOverflow(page: Page) {
  const bounds = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(bounds.document).toBeLessThanOrEqual(bounds.viewport + 1);
  expect(bounds.body).toBeLessThanOrEqual(bounds.viewport + 1);
}
async function reachable(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeVisible();
  const bounds = await control.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(-1);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(
    page.viewportSize()!.width + 1,
  );
  await control.click({ trial: true });
}

async function groupedHeaderActions(page: Page) {
  const heading = page.locator(".store-heading");
  const toolbar = heading.locator(".store-toolbar");
  await expect(toolbar).toHaveCount(1);
  await expect(
    toolbar.getByRole("button", { name: "自定义添加", exact: true }),
  ).toBeVisible();
  await expect(
    toolbar.getByRole("button", { name: "导入配置", exact: true }),
  ).toBeVisible();
  await expect(
    heading.getByRole("button", { name: "刷新工具服务", exact: true }),
  ).toBeVisible();
  if (page.viewportSize()!.width >= 1400) {
    const title = await heading.locator("h1").boundingBox();
    const actions = await toolbar.boundingBox();
    expect(title).not.toBeNull();
    expect(actions).not.toBeNull();
    expect(actions!.x).toBeGreaterThanOrEqual(title!.x + title!.width);
    expect(
      Math.min(title!.y + title!.height, actions!.y + actions!.height) -
        Math.max(title!.y, actions!.y),
    ).toBeGreaterThan(0);
  }
}

async function flatHorizontalRows(page: Page, kind: "catalog" | "installed") {
  await page.mouse.move(0, 0);
  const rows = page.locator(
    kind === "catalog" ? ".catalog-card" : ".tool-server",
  );
  const layout = await rows.evaluateAll(
    (elements, kind) =>
      elements.map((element) => {
        const rect = (selector: string) => {
          const target = element.querySelector(selector);
          if (!target) throw new Error(`Missing row element: ${selector}`);
          const bounds = target.getBoundingClientRect();
          return {
            left: bounds.left,
            right: bounds.right,
            top: bounds.top,
            bottom: bounds.bottom,
          };
        };
        const bounds = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const color = style.backgroundColor.match(/[\d.]+/g) ?? [];
        const description = element.querySelector(
          kind === "catalog" ? ".catalog-content > p" : ".server-url",
        ) as HTMLElement;
        if (!description) throw new Error("Missing row description");
        return {
          row: {
            left: bounds.left,
            right: bounds.right,
            top: bounds.top,
            bottom: bounds.bottom,
          },
          icon: rect(".catalog-icon"),
          text: rect(
            kind === "catalog" ? ".catalog-content" : ".server-identity",
          ),
          action: rect(kind === "catalog" ? ".catalog-add" : ".server-actions"),
          backgroundAlpha:
            style.backgroundColor === "transparent"
              ? 0
              : color.length === 4
                ? Number(color[3])
                : 1,
          sideBorders:
            parseFloat(style.borderLeftWidth) +
            parseFloat(style.borderRightWidth),
          separator:
            parseFloat(style.borderTopWidth) +
            parseFloat(style.borderBottomWidth),
          radius: parseFloat(style.borderTopLeftRadius),
          shadow: style.boxShadow,
          description: {
            scrollWidth: description.scrollWidth,
            width: description.clientWidth,
            scrollHeight: description.scrollHeight,
            height: description.clientHeight,
            lineHeight: parseFloat(getComputedStyle(description).lineHeight),
          },
        };
      }),
    kind,
  );
  expect(layout.length).toBeGreaterThan(1);
  expect(layout.some((entry) => entry.separator > 0)).toBe(true);
  for (const [index, item] of layout.entries()) {
    expect(Math.abs(item.row.left - layout[0]!.row.left)).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(item.row.right - layout[0]!.row.right)).toBeLessThanOrEqual(
      1,
    );
    if (index > 0)
      expect(item.row.top).toBeGreaterThanOrEqual(
        layout[index - 1]!.row.bottom - 1,
      );
    expect(item.backgroundAlpha).toBe(0);
    expect(item.sideBorders).toBe(0);
    expect(item.radius).toBeLessThanOrEqual(4);
    expect(item.shadow).toBe("none");
    expect(item.icon.right).toBeLessThanOrEqual(item.text.left + 1);
    expect(item.action.right).toBeLessThanOrEqual(item.row.right + 1);
    expect(
      Math.min(item.text.bottom, item.icon.bottom) -
        Math.max(item.text.top, item.icon.top),
    ).toBeGreaterThan(0);
    if (kind === "installed" && page.viewportSize()!.width <= 820) {
      expect(item.action.left).toBeGreaterThanOrEqual(item.text.left - 1);
      expect(item.action.top).toBeGreaterThanOrEqual(item.text.bottom - 1);
    } else {
      expect(item.text.right).toBeLessThanOrEqual(item.action.left + 1);
      expect(
        Math.min(item.text.bottom, item.action.bottom) -
          Math.max(item.text.top, item.action.top),
      ).toBeGreaterThan(0);
    }
    expect(item.description.scrollWidth).toBeLessThanOrEqual(
      item.description.width + 1,
    );
    expect(item.description.scrollHeight).toBeLessThanOrEqual(
      item.description.height + 1,
    );
  }
  if (kind === "catalog" && page.viewportSize()!.width <= 390)
    expect(
      layout.some(
        (item) => item.description.height > item.description.lineHeight * 1.5,
      ),
    ).toBe(true);
}

test("MCP商店发现、分类、预设添加、真实工具测试、配置导入与已添加管理适配多种屏幕", async ({
  page,
}) => {
  test.setTimeout(150000);
  await mkdir("artifacts/mcp-store", { recursive: true });
  await mockWorkspaceAccount(page);
  const servers = new Map<string, Server>();
  const mutations: { id: string; body: Record<string, unknown> }[] = [];
  const tested: string[] = [];
  const deleted: string[] = [];
  await page.route("**/api/v1/me/agent/mcp/**", async (route) => {
    const request = route.request();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const path = new URL(request.url()).pathname.replace(
      "/api/v1/me/agent/mcp",
      "",
    );
    if (path === "/servers" && request.method() === "GET") {
      await route.fulfill({ headers, json: { data: [...servers.values()] } });
      return;
    }
    const id = path.split("/")[2]!;
    if (path.endsWith("/test") && request.method() === "POST") {
      tested.push(id);
      const server = servers.get(id)!;
      await route.fulfill({
        headers,
        json: {
          data: [
            {
              serverId: id,
              serverName: server.name,
              name: "search_web",
              description: "测试服务返回的网页搜索能力",
              inputSchema: {
                type: "object",
                properties: { query: { type: "string" } },
              },
              annotations: { readOnlyHint: true },
            },
            {
              serverId: id,
              serverName: server.name,
              name: "read_article",
              description: "测试服务返回的正文读取能力",
              inputSchema: { type: "object" },
              annotations: { readOnlyHint: true },
            },
          ],
        },
      });
      return;
    }
    if (request.method() === "PUT") {
      const body = request.postDataJSON() as {
        name: string;
        url: string;
        enabled: boolean;
        token?: string;
      };
      mutations.push({ id, body });
      const previous = servers.get(id);
      const server: Server = {
        id,
        name: body.name,
        url: body.url,
        enabled: body.enabled,
        hasToken: Object.hasOwn(body, "token")
          ? Boolean(body.token)
          : (previous?.hasToken ?? false),
      };
      servers.set(id, server);
      await route.fulfill({ headers, json: { data: server } });
      return;
    }
    if (request.method() === "DELETE") {
      deleted.push(id);
      servers.delete(id);
      await route.fulfill({ status: 204, headers });
      return;
    }
    await route.fulfill({ status: 404, headers, json: {} });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/agent-tools", { waitUntil: "domcontentloaded" });
  const heading = page.getByRole("heading", { name: "MCP 商店", exact: true });
  await expect(heading).toBeVisible({ timeout: 15_000 });
  const discover = page.getByRole("tab", { name: "发现", exact: true });
  const installed = page.getByRole("tab", { name: /^已添加/ });
  const search = page.getByRole("searchbox", { name: "搜索工具", exact: true });
  const catalog = page.locator(".catalog-card");
  await expect(discover).toHaveAttribute("aria-selected", "true");
  await expect(catalog).toHaveCount(MCP_CATALOG.length);
  await expect(
    page.getByRole("button", { name: "添加Exa 搜索", exact: true }),
  ).toBeEnabled();
  await search.fill("context7");
  await expect(catalog).toHaveCount(1);
  await expect(catalog).toContainText("Context7");
  await page.getByRole("button", { name: "清空搜索", exact: true }).click();
  await page
    .getByRole("navigation", { name: "工具分类" })
    .getByRole("button", { name: "知识与文档", exact: true })
    .click();
  await expect(catalog).toHaveCount(4);
  await expect(catalog.filter({ hasText: "DeepWiki" })).toHaveCount(1);
  await page
    .getByRole("navigation", { name: "工具分类" })
    .getByRole("button", { name: "全部", exact: true })
    .click();
  await search.fill("并不存在的工具服务");
  await expect(
    page.getByRole("heading", { name: "没有找到匹配的工具", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "查看全部工具", exact: true }).click();
  await expect(catalog).toHaveCount(MCP_CATALOG.length);

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await noHorizontalOverflow(page);
    await reachable(
      page,
      page.getByRole("button", { name: "导入配置", exact: true }),
    );
    await reachable(page, catalog.first().locator(".catalog-add"));
    await reachable(page, catalog.last().locator(".catalog-add"));
    await groupedHeaderActions(page);
    await flatHorizontalRows(page, "catalog");
    await heading.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `artifacts/mcp-store/discover-${width}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "添加Exa 搜索", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Exa 搜索", exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("MCP 服务地址", { exact: true })).toHaveValue(
    "https://mcp.exa.ai/mcp",
  );
  await expect(dialog.getByLabel("访问凭据", { exact: false })).toHaveValue("");
  await dialog.getByRole("button", { name: "添加工具", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(installed).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".tool-server")).toHaveCount(1);
  expect(mutations).toHaveLength(1);
  expect(mutations[0]!.body).not.toHaveProperty("token");
  const exa = page.locator(".tool-server").filter({
    has: page.getByRole("heading", { name: "Exa 搜索", exact: true }),
  });
  await exa.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(exa.locator(".discovered-tools")).toContainText(
    "连接成功 · 2 个工具",
  );
  await expect(exa.locator(".discovered-tools")).toContainText("search_web");
  await expect(exa.locator(".discovered-tools")).toContainText("read_article");
  expect(tested).toEqual([mutations[0]!.id]);

  await discover.click();
  await expect(
    page.getByRole("button", { name: "已添加Exa 搜索", exact: true }),
  ).toBeDisabled();
  expect(mutations).toHaveLength(1);
  await page
    .getByRole("button", { name: "添加Tavily 搜索", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "添加工具", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Tavily API Key");
  expect(mutations).toHaveLength(1);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();

  const importSecret = "synthetic-import-token-never-echo";
  const commandSecret = "synthetic-command-secret-never-echo";
  await page.getByRole("button", { name: "导入配置", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("配置 JSON", { exact: true }).fill(
    JSON.stringify({
      mcpServers: {
        远程资料库: {
          url: "https://import-mcp.example.test/mcp",
          headers: { Authorization: `Bearer ${importSecret}` },
        },
        重复资料库: { url: "https://import-mcp.example.test/mcp" },
        已添加Exa: { url: "https://mcp.exa.ai/mcp" },
        暂不导入: { url: "https://skip-mcp.example.test/mcp" },
        [commandSecret]: {
          command: "npx",
          args: ["local-mcp"],
          env: { SECRET: commandSecret },
        },
      },
    }),
  );
  await dialog.getByRole("button", { name: "预览配置", exact: true }).click();
  await expect(dialog.locator(".import-entry")).toHaveCount(3);
  await expect(dialog.locator(".import-warnings")).toContainText("stdio");
  await expect(dialog.locator(".import-warnings")).toContainText("重复");
  await expect(dialog.getByLabel("配置 JSON", { exact: true })).toHaveCount(0);
  expect(await dialog.innerText()).not.toContain(importSecret);
  expect(await dialog.innerText()).not.toContain(commandSecret);
  await dialog
    .getByRole("checkbox", { name: "选择导入暂不导入", exact: true })
    .uncheck();
  await expect(
    dialog.getByRole("button", { name: "添加所选（2）", exact: true }),
  ).toBeEnabled();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await noHorizontalOverflow(page);
    await reachable(
      page,
      dialog.getByRole("button", { name: "添加所选（2）", exact: true }),
    );
    const overflow = await dialog.evaluate(
      (element) => element.scrollWidth > element.clientWidth + 1,
    );
    expect(overflow).toBe(false);
    await page.screenshot({
      path: `artifacts/mcp-store/import-${width}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog
    .getByRole("button", { name: "添加所选（2）", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "完成", exact: true }),
  ).toBeEnabled();
  expect(mutations).toHaveLength(2);
  expect(mutations[1]!.body).toMatchObject({
    name: "远程资料库",
    token: importSecret,
  });
  expect(servers.size).toBe(2);
  expect(
    [...servers.values()].some((server) => server.name === "暂不导入"),
  ).toBe(false);
  await dialog.getByRole("button", { name: "完成", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".tool-server")).toHaveCount(2);
  const imported = page.locator(".tool-server").filter({
    has: page.getByRole("heading", { name: "远程资料库", exact: true }),
  });
  await imported
    .getByRole("switch", { name: "停用远程资料库", exact: true })
    .click();
  await expect(
    imported.getByRole("switch", { name: "启用远程资料库", exact: true }),
  ).toHaveAttribute("aria-checked", "false");
  await imported
    .getByRole("switch", { name: "启用远程资料库", exact: true })
    .click();
  await expect(
    imported.getByRole("switch", { name: "停用远程资料库", exact: true }),
  ).toHaveAttribute("aria-checked", "true");
  expect(
    mutations
      .slice(2)
      .every((mutation) => !Object.hasOwn(mutation.body, "token")),
  ).toBe(true);
  await imported
    .getByRole("button", { name: "编辑远程资料库", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("访问凭据", { exact: false })).toHaveValue("");
  await expect(dialog.getByLabel("访问凭据", { exact: false })).toHaveAttribute(
    "type",
    "password",
  );
  await dialog
    .getByLabel("服务名称", { exact: true })
    .fill("远程资料库（常用）");
  await dialog.getByRole("button", { name: "保存服务", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(mutations.at(-1)!.body).not.toHaveProperty("token");
  expect(
    [...servers.values()].find((server) => server.name === "远程资料库（常用）")
      ?.hasToken,
  ).toBe(true);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await noHorizontalOverflow(page);
    const lastServer = page.locator(".tool-server").last();
    await reachable(page, lastServer.getByRole("switch"));
    await reachable(page, lastServer.getByRole("button", { name: /^编辑/ }));
    await reachable(
      page,
      lastServer.getByRole("button", { name: "测试连接", exact: true }),
    );
    await reachable(page, lastServer.getByRole("button", { name: /^删除/ }));
    await groupedHeaderActions(page);
    await flatHorizontalRows(page, "installed");
    await heading.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `artifacts/mcp-store/installed-${width}.png`,
      fullPage: true,
    });
  }
  expect(await page.locator("body").innerText()).not.toContain(importSecret);
  expect(tested).toHaveLength(1);
  const renamed = page.locator(".tool-server").filter({
    has: page.getByRole("heading", {
      name: "远程资料库（常用）",
      exact: true,
    }),
  });
  await renamed
    .getByRole("button", { name: "删除远程资料库（常用）", exact: true })
    .click();
  dialog = page.getByRole("dialog", { name: "删除工具服务", exact: true });
  await expect(dialog).toContainText("远程资料库（常用）");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  expect(deleted).toEqual([]);
  expect(servers.size).toBe(2);
  await renamed
    .getByRole("button", { name: "删除远程资料库（常用）", exact: true })
    .click();
  await dialog.getByRole("button", { name: "删除服务", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".tool-server")).toHaveCount(1);
  expect(deleted).toEqual([mutations[1]!.id]);
  expect(servers.size).toBe(1);
  await expect(exa).toBeVisible();
});
