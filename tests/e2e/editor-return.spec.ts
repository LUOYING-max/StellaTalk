import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

const personaId = "return-persona";
const profilePath = `/personas/${personaId}`;
const originalName = "返回路径伙伴";
const originalPrompt = "保留原来的性格正文。";

async function seedEditors(page: Page) {
  await mockWorkspaceAccount(page);
  await page.goto("/chats", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("region", { name: "会话列表", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    const now = Date.now();
    await db.personas.put({
      id: "return-persona",
      name: "返回路径伙伴",
      avatar: "返",
      description: "用于验证编辑返回的独立浏览器资料",
      systemPrompt: "保留原来的性格正文。",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      agent: {
        enabled: false,
        explicitlyDisabled: true,
        tools: [],
        maxToolCalls: 3,
      },
      createdAt: now,
      updatedAt: now,
    });
    await db.spaces.put({
      id: "return-space",
      name: "返回路径群聊",
      description: "",
      icon: "群",
      color: "#aabbcc",
      groupPrompt: "",
      turnPolicy: "round_robin",
      maxRounds: 1,
      maxCalls: 12,
      createdAt: now,
      updatedAt: now,
    });
    await db.space_members.put({
      spaceId: "return-space",
      personaId: "return-persona",
      sortOrder: 0,
      isModerator: true,
    });
    await db.conversations.bulkPut([
      {
        id: "return-private",
        kind: "private",
        title: "返回路径伙伴",
        personaId: "return-persona",
        createdAt: now,
        lastMessageAt: now,
      },
      {
        id: "return-group",
        kind: "group",
        title: "返回路径群聊",
        spaceId: "return-space",
        createdAt: now,
        lastMessageAt: now,
      },
    ]);
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
}

function personaEditor(page: Page) {
  return page.getByRole("dialog", { name: "编辑 AI 伙伴", exact: true });
}

async function expectProfile(page: Page, name = originalName) {
  await expect(page).toHaveURL(new RegExp(`${profilePath}$`));
  await expect(
    page.locator(".persona-profile-page .moment-profile-hero h1"),
  ).toHaveText(name);
  await expect(personaEditor(page)).toHaveCount(0);
}

async function editProfile(page: Page) {
  await page.getByRole("link", { name: "编辑伙伴资料", exact: true }).click();
  const editor = personaEditor(page);
  await expect(editor).toBeVisible();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/settings/personas" &&
      url.searchParams.get("returnTo") === profilePath &&
      !url.searchParams.has("edit") &&
      !url.searchParams.has("editor"),
  );
  return editor;
}

async function savedPersona(page: Page) {
  return page.evaluate(async () => {
    const path = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ path);
    const persona = await db.personas.get("return-persona");
    return {
      name: persona.name as string,
      prompt: persona.systemPrompt as string,
    };
  });
}

for (const width of [390, 1366]) {
  test(`${width}px 伙伴主页编辑：关闭、取消、Escape、浏览器返回与保存均回到原主页`, async ({
    page,
  }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: 900 });
    await seedEditors(page);
    await page.goto(profilePath);
    await expectProfile(page);
    await page.getByRole("button", { name: "发消息", exact: true }).click();
    await expect(personaEditor(page)).toBeVisible();
    await personaEditor(page)
      .getByRole("button", { name: "关闭弹窗", exact: true })
      .click();
    await expectProfile(page);
    for (const action of [
      "close",
      "cancel",
      "escape",
      "back",
      "save",
    ] as const) {
      const editor = await editProfile(page);
      const changedName =
        action === "save" ? "返回路径伙伴已保存" : "不应保存的草稿";
      await editor.getByLabel("伙伴的名字", { exact: true }).fill(changedName);
      if (action === "close")
        await editor
          .getByRole("button", { name: "关闭弹窗", exact: true })
          .click();
      else if (action === "cancel")
        await editor.getByRole("button", { name: "取消", exact: true }).click();
      else if (action === "escape") await page.keyboard.press("Escape");
      else if (action === "back") await page.goBack();
      else
        await editor
          .getByRole("button", { name: "保存伙伴", exact: true })
          .click();
      const expectedName = action === "save" ? changedName : originalName;
      await expectProfile(page, expectedName);
      expect(await savedPersona(page)).toEqual({
        name: expectedName,
        prompt: originalPrompt,
      });
    }
    await page.screenshot({
      path: `.cache/editor-return-profile-${width}.png`,
      animations: "disabled",
    });
    await page.goBack();
    await expect(page).toHaveURL(new RegExp("/chats$"));
    await expect(personaEditor(page)).toHaveCount(0);
  });
}

test("主页嵌套性格编辑只返回父编辑层，关闭或保存父层仍回主页", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  await seedEditors(page);
  await page.goto(profilePath);
  await expectProfile(page);
  for (const action of ["cancel", "escape", "back", "done"] as const) {
    const parent = await editProfile(page);
    await parent.getByRole("button", { name: "编辑性格", exact: true }).click();
    const document = page.getByRole("region", {
      name: "编辑性格",
      exact: true,
    });
    await expect(document).toBeVisible();
    await expect(personaEditor(page)).toHaveCount(0);
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("returnTo") === profilePath &&
        url.searchParams.get("editor") === "personality" &&
        url.searchParams.get("draft") === personaId,
    );
    await document
      .getByLabel("角色提示词", { exact: true })
      .fill("完成后保存的性格正文。");
    if (action === "cancel")
      await document.getByRole("button", { name: "取消", exact: true }).click();
    else if (action === "escape") await page.keyboard.press("Escape");
    else if (action === "back") await page.goBack();
    else
      await document.getByRole("button", { name: "完成", exact: true }).click();
    await expect(document).toHaveCount(0);
    await expect(parent).toBeVisible();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/settings/personas" &&
        url.searchParams.get("returnTo") === profilePath &&
        !url.searchParams.has("editor"),
    );
    expect((await savedPersona(page)).prompt).toBe(originalPrompt);
    if (action === "done")
      await parent
        .getByRole("button", { name: "保存伙伴", exact: true })
        .click();
    else
      await parent
        .getByRole("button", { name: "关闭弹窗", exact: true })
        .click();
    await expectProfile(page);
    expect((await savedPersona(page)).prompt).toBe(
      action === "done" ? "完成后保存的性格正文。" : originalPrompt,
    );
  }
  await page.screenshot({
    path: ".cache/editor-return-nested-profile.png",
    animations: "disabled",
  });
});

test("聊天信息来源的伙伴与群聊编辑：取消和保存都回原聊天信息", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  await seedEditors(page);
  for (const kind of ["private", "group"] as const) {
    const path = `/chats/return-${kind}/info`;
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "聊天信息", exact: true }),
    ).toBeVisible();
    if (kind === "group") {
      const settings = page.getByRole("region", {
        name: "聊天设置",
        exact: true,
      });
      await expect(
        settings.getByRole("button", { name: "查看聊天记录", exact: true }),
      ).toHaveCount(1);
      await expect(
        page.getByRole("button", { name: "查看聊天记录", exact: true }),
      ).toHaveCount(1);
      await expect(
        page.getByRole("link", { name: "伙伴主页与动态", exact: true }),
      ).toHaveCount(0);
      await settings
        .getByRole("button", { name: "查看聊天记录", exact: true })
        .click();
      await expect(page).toHaveURL(new RegExp("/chats/return-group$"));
      const history = page.getByRole("dialog", {
        name: "聊天记录",
        exact: true,
      });
      await expect(history).toBeVisible();
      await history
        .getByRole("button", { name: "关闭聊天记录", exact: true })
        .click();
      await page
        .getByRole("button", { name: "更多对话操作", exact: true })
        .click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
    }
    for (const save of [false, true]) {
      await page
        .getByRole("link", {
          name: kind === "private" ? "编辑 AI" : "编辑群聊",
          exact: true,
        })
        .click();
      if (kind === "private") {
        const editor = personaEditor(page);
        await expect(editor).toBeVisible();
        await editor
          .getByLabel("伙伴的名字", { exact: true })
          .fill("聊天信息伙伴已保存");
        await editor
          .getByRole("button", {
            name: save ? "保存伙伴" : "取消",
            exact: true,
          })
          .click();
      } else {
        await expect(
          page.getByRole("heading", { name: "编辑群聊", exact: true }),
        ).toBeVisible();
        await page
          .getByLabel("群聊名称", { exact: true })
          .fill("聊天信息群聊已保存");
        if (save)
          await page
            .getByRole("button", { name: "保存群聊", exact: true })
            .click();
        else
          await page.getByRole("link", { name: "取消", exact: true }).click();
      }
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(
        page.getByRole("heading", { name: "聊天信息", exact: true }),
      ).toBeVisible();
      await expect(page.locator(".info-identity strong")).toHaveText(
        save
          ? kind === "private"
            ? "聊天信息伙伴已保存"
            : "聊天信息群聊已保存"
          : kind === "private"
            ? originalName
            : "返回路径群聊",
      );
    }
    await page.screenshot({
      path: `.cache/editor-return-${kind}-info.png`,
      fullPage: true,
      animations: "disabled",
    });
  }
});
