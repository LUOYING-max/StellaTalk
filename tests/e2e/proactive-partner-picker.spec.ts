import { expect, test } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test("主动来信按伙伴选择，未聊天伙伴只在保存时创建会话，规则相互隔离", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspaceAccount(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: class {
        static permission = "granted";
        static async requestPermission() {
          return "granted";
        }
      },
    });
  });
  const policy = (
    conversationId: string,
    personaId: string,
    version: number,
  ) => ({
    conversationId,
    personaId,
    conversationTitle: "已存在的聊天",
    version,
    enabled: true,
    notificationsEnabled: true,
    intervalMinutes: 45,
    probabilityPercent: 20,
    idleMinutes: 30,
    cooldownMinutes: 120,
    dailyLimit: 3,
    timezone: "Asia/Shanghai",
    quietStart: "23:00",
    quietEnd: "08:00",
    nextCheckAt: 0,
    lastSentAt: 0,
    lastUserMessageAt: 0,
    lastRoll: null,
    lastOutcome: "not_idle",
    lastCheckedAt: 0,
    errorMessage: "",
    sentToday: 0,
    currentProbabilityPercent: 20,
    consecutiveMisses: 0,
    lastProbabilityPercent: 0,
  });
  const rules = new Map<string, Record<string, unknown>>([
    ["cloud-picker-a", policy("cloud-picker-a", "picker-a", 4)],
  ]);
  const saves: { id: string; personaId: string; version: number }[] = [];
  await page.route("**/api/v1/me/proactive**", async (route) => {
    const request = route.request();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    const path = new URL(request.url()).pathname.replace(
      "/api/v1/me/proactive",
      "",
    );
    if (!path)
      return route.fulfill({ headers, json: { data: [...rules.values()] } });
    if (path === "/inbox")
      return route.fulfill({ headers, json: { data: [] } });
    if (request.method() === "PUT") {
      const body = request.postDataJSON();
      const id = decodeURIComponent(path.slice(1));
      saves.push({ id, personaId: body.personaId, version: body.version });
      const next = {
        ...policy(id, body.personaId, body.version + 1),
        ...body,
        version: body.version + 1,
      };
      rules.set(id, next);
      return route.fulfill({ headers, json: { data: next } });
    }
    return route.fulfill({ status: 204, headers });
  });
  await page.goto("/chats");
  await expect(
    page.getByRole("button", { name: "我的资料", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const storePath = "/src/stores/workspace.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const { useWorkspaceStore } = await import(/* @vite-ignore */ storePath);
    const avatar = (color: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1600;
      canvas.height = 900;
      const drawing = canvas.getContext("2d")!;
      drawing.fillStyle = color;
      drawing.fillRect(0, 0, canvas.width, canvas.height);
      drawing.fillStyle = "#fff";
      drawing.beginPath();
      drawing.arc(800, 450, 280, 0, Math.PI * 2);
      drawing.fill();
      return canvas.toDataURL("image/jpeg", 0.8);
    };
    await db.personas.bulkPut([
      {
        id: "picker-a",
        name: "已聊天伙伴",
        avatar: avatar("#95adcb"),
        description: "",
        systemPrompt: "",
        connectionId: "",
        model: "",
        temperature: 0.7,
        maxOutputTokens: 1000,
        memoryEnabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "picker-b",
        name: "未聊天伙伴",
        avatar: avatar("#c8a9b9"),
        description: "",
        systemPrompt: "",
        connectionId: "",
        model: "",
        temperature: 0.7,
        maxOutputTokens: 1000,
        memoryEnabled: true,
        createdAt: 2,
        updatedAt: 2,
      },
    ]);
    await db.conversations.bulkPut([
      {
        id: "picker-chat-a",
        personaId: "picker-a",
        kind: "private",
        title: "聊天标题不等于伙伴名字",
        createdAt: 1,
        lastMessageAt: 1,
      },
      {
        id: "picker-chat-a-duplicate",
        personaId: "picker-a",
        kind: "private",
        title: "同伙伴另一个聊天",
        createdAt: 2,
        lastMessageAt: 2,
      },
    ]);
    await useWorkspaceStore().refresh();
    history.pushState({}, "", "/proactive?conversation=picker-chat-a");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const picker = page.getByRole("combobox", { name: "主动来信伙伴" });
  await expect(picker).toContainText("已聊天伙伴");
  await picker.click();
  await expect(page.getByRole("option")).toHaveCount(2);
  await expect(
    page.getByRole("option", { name: "未聊天伙伴", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".partner-picker .partner-avatar img")).toHaveCount(
    3,
  );
  await expect
    .poll(() =>
      page
        .locator(".partner-picker .partner-avatar img")
        .evaluateAll((images) =>
          images.every(
            (image) => (image as HTMLImageElement).naturalWidth === 1600,
          ),
        ),
    )
    .toBe(true);
  const avatarGeometry = await page
    .locator(".partner-picker .partner-avatar")
    .evaluateAll((avatars) =>
      avatars.map((avatar) => {
        const box = avatar.getBoundingClientRect();
        const image = avatar.querySelector("img")!;
        const picture = image.getBoundingClientRect();
        return {
          width: box.width,
          height: box.height,
          imageWidth: picture.width,
          imageHeight: picture.height,
          fit: getComputedStyle(image).objectFit,
          radius: getComputedStyle(avatar).borderRadius,
        };
      }),
    );
  expect(
    avatarGeometry.every(
      (avatar) =>
        avatar.width === 32 &&
        avatar.height === 32 &&
        avatar.imageWidth === avatar.imageHeight &&
        avatar.imageWidth <= 32 &&
        avatar.fit === "cover" &&
        avatar.radius === "50%",
    ),
  ).toBe(true);
  await page.screenshot({ path: ".cache/proactive-picker-light-390.png" });
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await page.screenshot({ path: ".cache/proactive-picker-dark-390.png" });
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await page.getByRole("option", { name: "未聊天伙伴", exact: true }).click();
  await expect(picker).toContainText("未聊天伙伴");
  const countChats = () =>
    page.evaluate(async () => {
      const path = "/src/data/db/index.ts";
      const { db } = await import(/* @vite-ignore */ path);
      return db.conversations.where("personaId").equals("picker-b").count();
    });
  expect(await countChats()).toBe(0);
  expect(saves).toHaveLength(0);
  await page.getByRole("button", { name: "保存主动来信设置" }).click();
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0]).toMatchObject({ personaId: "picker-b", version: 0 });
  expect(saves[0]!.id).not.toBe("cloud-picker-a");
  expect(await countChats()).toBe(1);
  await expect(
    page.getByRole("button", { name: "保存主动来信设置" }),
  ).toBeEnabled();
  await picker.click();
  await page.getByRole("option", { name: "已聊天伙伴", exact: true }).click();
  await page.getByRole("button", { name: "保存主动来信设置" }).click();
  await expect.poll(() => saves.length).toBe(2);
  expect(saves[1]).toEqual({
    id: "cloud-picker-a",
    personaId: "picker-a",
    version: 4,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
});
