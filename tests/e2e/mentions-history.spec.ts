import { expect, test, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

type StoredMessage = {
  id: string;
  conversationId: string;
  senderType: string;
  senderPersonaId?: string;
  mentionPersonaIds?: string[];
  content: string;
  createdAt: number;
};

async function seedWorkspace(page: Page) {
  await page.goto("/chats");
  await expect(page.locator(".profile-entry h1")).toBeVisible();
  await page.evaluate(async () => {
    const dbPath = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(db.name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(
          [
            "ai_connections",
            "personas",
            "conversations",
            "spaces",
            "space_members",
            "messages",
          ],
          "readwrite",
        );
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
        const now = Date.now();
        transaction.objectStore("ai_connections").put({
          id: "mention-connection",
          providerType: "openai",
          displayName: "提及浏览器测试",
          baseUrl: "https://mention.example.test/v1",
          apiKeyRef: "mention-browser-key",
          defaultModel: "mention-model-a",
          enabled: true,
          requestTimeoutMs: 10000,
          maxRetries: 0,
          createdAt: now,
          updatedAt: now,
        });
        const people = [
          {
            id: "mention-alice",
            name: "小春",
            avatar: "春",
            description: "温柔的春日伙伴",
            model: "mention-model-a",
          },
          {
            id: "mention-bob",
            name: "小夏",
            avatar: "夏",
            description: "热情的夏日伙伴",
            model: "mention-model-b",
          },
          {
            id: "mention-carol",
            name: "旁观伙伴",
            avatar: "旁",
            description: "未被点名时不参与回复",
            model: "",
          },
        ];
        people.forEach((person, index) => {
          transaction.objectStore("personas").put({
            ...person,
            systemPrompt: "只回答当前问题。",
            connectionId: index === 2 ? "" : "mention-connection",
            temperature: 0.7,
            maxOutputTokens: 256,
            memoryEnabled: true,
            createdAt: now,
            updatedAt: now,
          });
          transaction.objectStore("space_members").put({
            spaceId: "mention-team",
            personaId: person.id,
            sortOrder: index,
            isModerator: index === 0,
          });
        });
        transaction.objectStore("spaces").put({
          id: "mention-team",
          name: "双人点名测试组",
          description: "验证只回复指定成员",
          icon: "组",
          color: "#657b83",
          groupPrompt: "按点名顺序分别回复。",
          turnPolicy: "mention",
          maxRounds: 3,
          maxCalls: 5,
          maxOutputTokens: 2000,
          createdAt: now,
          updatedAt: now,
        });
        transaction.objectStore("conversations").put({
          id: "mention-private",
          kind: "private",
          title: "私聊提及回归",
          personaId: "mention-alice",
          createdAt: now,
          lastMessageAt: now,
        });
        transaction.objectStore("conversations").put({
          id: "mention-group",
          kind: "group",
          title: "群聊提及回归",
          spaceId: "mention-team",
          createdAt: now - 1,
          lastMessageAt: now - 1,
        });
        transaction.objectStore("conversations").put({
          id: "mention-history",
          kind: "private",
          title: "历史消息定位回归",
          personaId: "mention-alice",
          createdAt: now - 96000,
          lastMessageAt: now - 2,
        });
        transaction.objectStore("messages").put({
          id: "private-welcome",
          conversationId: "mention-private",
          senderType: "assistant",
          senderPersonaId: "mention-alice",
          content: "你好，榆树公园是另一段私聊中的关键词。",
          status: "sent",
          createdAt: now - 3,
        });
        for (let index = 0; index < 96; index++) {
          transaction.objectStore("messages").put({
            id: "history-" + String(index).padStart(3, "0"),
            conversationId: "mention-history",
            senderType: index % 2 ? "assistant" : "user",
            ...(index % 2 ? { senderPersonaId: "mention-alice" } : {}),
            content:
              index === 3
                ? "早期约定：榆树公园周六见面。"
                : index === 95
                  ? "最新会话落点编号95"
                  : "历史消息编号" + String(index).padStart(3, "0"),
            status: "sent",
            createdAt: now - 96000 + index * 1000,
          });
        }
      });
    } finally {
      database.close();
    }
    window.dispatchEvent(new Event("stellatalk:changed"));
    const path = "/src/core/security/credentials.ts";
    const { credentials } = await import(/* @vite-ignore */ path);
    await credentials.set(
      "mention-browser-key",
      "sk-browser-fixture-no-real-secret",
    );
  });
  await expect(
    page.locator('.recent-main[href="/chats/mention-private"]'),
  ).toBeVisible();
}

async function savedMessages(
  page: Page,
  conversationId: string,
): Promise<StoredMessage[]> {
  return page.evaluate(async (id) => {
    const dbPath = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ dbPath);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(db.name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const result = await new Promise<StoredMessage[]>((resolve, reject) => {
        const request = database
          .transaction("messages")
          .objectStore("messages")
          .index("conversationId")
          .getAll(id);
        request.onsuccess = () => resolve(request.result as StoredMessage[]);
        request.onerror = () => reject(request.error);
      });
      return result.sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      );
    } finally {
      database.close();
    }
  }, conversationId);
}

async function mockReplies(page: Page) {
  const requests: {
    model: string;
    messages: { role: string; content: string }[];
  }[] = [];
  await page.route("https://mention.example.test/**", async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const body = route.request().postDataJSON();
    requests.push(body);
    const content = body.model + " 的浏览器回归回复";
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      headers,
      body: `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 3 } })}\n\ndata: [DONE]\n\n`,
    });
  });
  return requests;
}

async function openChat(page: Page, id: string) {
  await page.locator(`.recent-main[href="/chats/${id}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/chats/${id}$`));
  await expect(
    page.getByRole("textbox", { name: "聊天消息", exact: true }),
  ).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
});

test("私聊输入 @ 显示人物卡，选择后发送并可长按助手头像再次提及", async ({
  page,
}) => {
  const requests = await mockReplies(page);
  await seedWorkspace(page);
  await openChat(page, "mention-private");
  const composer = page.getByRole("textbox", { name: "聊天消息", exact: true });
  await composer.fill("@");
  const picker = page.getByRole("listbox", { name: "可提及伙伴", exact: true });
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("option")).toHaveCount(1);
  const person = picker.getByRole("option", { name: /小春/ });
  await expect(person).toContainText("温柔的春日伙伴");
  await expect(person.locator(".user-avatar")).toHaveCount(1);
  await page.screenshot({
    path: ".cache/mentions-picker-mobile.png",
    fullPage: true,
  });
  await person.click();
  await expect(composer).toHaveValue("@小春 ");
  await expect(picker).toHaveCount(0);
  await composer.pressSequentially("你好。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant").last()).toContainText(
    "mention-model-a 的浏览器回归回复",
  );
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]!.model).toBe("mention-model-a");
  await expect
    .poll(
      async () =>
        (await savedMessages(page, "mention-private")).find(
          (message) => message.senderType === "user",
        )?.mentionPersonaIds,
    )
    .toEqual(["mention-alice"]);
  const avatar = page
    .getByRole("button", { name: "提及 小春", exact: true })
    .last();
  await expect(avatar).toBeEnabled();
  await expect(page.locator(".messages-scroll")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await avatar.scrollIntoViewIfNeeded();
  // The completed reply may still be applying its final scroll-to-bottom.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const point = await avatar.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return {
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    };
  });
  const hold = {
    pointerId: 51,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    ...point,
  };
  await avatar.dispatchEvent("pointerdown", hold);
  await expect(picker).toBeVisible();
  await avatar.dispatchEvent("pointerup", hold);
  await expect(picker.getByRole("option", { name: /小春/ })).toContainText(
    "温柔的春日伙伴",
  );
  await picker.getByRole("option", { name: /小春/ }).click();
  await expect(composer).toHaveValue("@小春 ");
  await expect(picker).toHaveCount(0);
  expect(requests).toHaveLength(1);
});

test("群聊输入@选人，长按成员头像直接提及并保存稳定成员 ID", async ({
  page,
}) => {
  const requests = await mockReplies(page);
  await seedWorkspace(page);
  await openChat(page, "mention-group");
  const composer = page.getByRole("textbox", { name: "聊天消息", exact: true });
  await composer.fill("@");
  let picker = page.getByRole("listbox", { name: "可提及伙伴", exact: true });
  await expect(picker.getByRole("option")).toHaveCount(3);
  await picker.getByRole("option", { name: /小夏/ }).click();
  await expect(composer).toHaveValue("@小夏 ");
  await composer.pressSequentially("@");
  picker = page.getByRole("listbox", { name: "可提及伙伴", exact: true });
  await picker.getByRole("option", { name: /小春/ }).click();
  await expect(composer).toHaveValue("@小夏 @小春 ");
  await composer.pressSequentially("请依次回答。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".message-assistant")).toHaveCount(2);
  await expect(
    page.locator(".message-assistant .message-meta strong"),
  ).toHaveText(["小夏", "小春"]);
  await expect(page.locator(".message-assistant .message-content")).toHaveText([
    "mention-model-b 的浏览器回归回复",
    "mention-model-a 的浏览器回归回复",
  ]);
  await expect(
    page.getByRole("button", { name: "停止生成", exact: true }),
  ).toHaveCount(0);
  expect(requests.map((request) => request.model)).toEqual([
    "mention-model-b",
    "mention-model-a",
  ]);
  const messages = await savedMessages(page, "mention-group");
  expect(
    messages.find((message) => message.senderType === "user"),
  ).toMatchObject({
    content: "@小夏 @小春 请依次回答。",
    mentionPersonaIds: ["mention-bob", "mention-alice"],
  });
  expect(
    messages
      .filter((message) => message.senderType === "assistant")
      .map((message) => message.senderPersonaId),
  ).toEqual(["mention-bob", "mention-alice"]);
  expect(
    messages.some((message) => message.senderPersonaId === "mention-carol"),
  ).toBe(false);

  const avatar = page
    .getByRole("button", { name: "提及 小夏", exact: true })
    .last();
  await avatar.scrollIntoViewIfNeeded();
  const hold = {
    pointerId: 72,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: 40,
    clientY: 250,
  };
  await avatar.dispatchEvent("pointerdown", hold);
  await expect(composer).toHaveValue("@小夏 ");
  await expect(picker).toHaveCount(0);
  await avatar.dispatchEvent("contextmenu");
  await avatar.dispatchEvent("pointerup", hold);
  await expect(composer).toHaveValue("@小夏 ");
  await composer.pressSequentially("再回答一次。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect.poll(() => requests.length).toBe(3);
  await expect
    .poll(
      async () =>
        (await savedMessages(page, "mention-group"))
          .filter((message) => message.senderType === "user")
          .at(-1)?.mentionPersonaIds,
    )
    .toEqual(["mention-bob"]);
});

test("96 条消息可搜索窗口外早期记录、定位高亮上下文并返回最新消息", async ({
  page,
}) => {
  const requests = await mockReplies(page);
  await seedWorkspace(page);
  await openChat(page, "mention-history");
  await expect(page.locator(".message")).toHaveCount(50);
  await expect(page.locator("#message-history-003")).toHaveCount(0);
  await expect(page.locator("#message-history-095")).toBeInViewport();
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await page.getByRole("button", { name: "查看聊天记录", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "聊天记录", exact: true });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("textbox", { name: "搜索聊天记录", exact: true })
    .fill("榆树公园");
  await expect(dialog.locator(".history-result")).toHaveCount(1);
  const result = dialog.locator('[data-message-id="history-003"]');
  await expect(result.locator("mark")).toHaveText("榆树公园");
  await page.screenshot({
    path: ".cache/history-search-mobile.png",
    fullPage: true,
  });
  await result.click();
  await expect(dialog).toHaveCount(0);
  const target = page.locator("#message-history-003");
  await expect(target).toContainText("早期约定：榆树公园周六见面。");
  await expect(target).toHaveClass(/message-found/);
  await expect(target).toBeInViewport();
  await expect(target).toBeFocused();
  await expect(page.locator("#message-history-002")).toHaveCount(1);
  await expect(page.locator("#message-history-004")).toHaveCount(1);
  await page.getByRole("button", { name: "返回最新消息", exact: true }).click();
  await expect(page.locator(".message")).toHaveCount(50);
  await expect(target).toHaveCount(0);
  await expect(page.locator(".message-found")).toHaveCount(0);
  await expect(page.locator("#message-history-095")).toBeInViewport();
  await expect(
    page.getByRole("button", { name: "返回最新消息", exact: true }),
  ).toHaveCount(0);
  expect(requests).toHaveLength(0);
});

test("聊天信息可连续定位历史记录，保留关键词并在切换会话后清空", async ({
  page,
}) => {
  const requests = await mockReplies(page);
  await seedWorkspace(page);
  await openChat(page, "mention-history");
  await expect(
    page.getByRole("button", { name: "搜索聊天记录", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await page.getByRole("button", { name: "查看聊天记录", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "聊天记录", exact: true });
  const search = dialog.getByRole("textbox", {
    name: "搜索聊天记录",
    exact: true,
  });
  await expect(search).toHaveAttribute(
    "placeholder",
    "搜索本会话全部聊天记录中的关键词",
  );
  await search.fill("榆树公园");
  await expect(dialog.locator(".history-result")).toHaveCount(1);
  await dialog.locator('[data-message-id="history-003"]').click();
  await expect(page.locator("#message-history-003")).toBeInViewport();
  const locationBar = page.locator(".history-location-bar");
  await expect(locationBar).toBeInViewport();
  await locationBar
    .getByRole("button", { name: "继续查找", exact: true })
    .click();
  await expect(search).toHaveValue("榆树公园");
  await expect(dialog.locator(".history-result")).toHaveCount(1);
  await search.fill("历史消息编号010");
  await expect(dialog.locator(".history-result")).toHaveCount(1);
  await dialog.locator('[data-message-id="history-010"]').click();
  await expect(page.locator("#message-history-010")).toHaveClass(
    /message-found/,
  );
  await expect(page.locator("#message-history-010")).toBeInViewport();
  await expect(page.locator("#message-history-003")).not.toHaveClass(
    /message-found/,
  );
  await expect(locationBar).toBeInViewport();
  await page.screenshot({
    path: ".cache/history-location-controls-mobile.png",
    fullPage: true,
  });
  await locationBar
    .getByRole("button", { name: "返回最新消息", exact: true })
    .click();
  await expect(page.locator("#message-history-095")).toBeInViewport();
  await expect(locationBar).toHaveCount(0);
  await page.getByRole("link", { name: "返回聊天列表", exact: true }).click();
  await openChat(page, "mention-private");
  await page.getByRole("button", { name: "更多对话操作", exact: true }).click();
  await page.getByRole("button", { name: "查看聊天记录", exact: true }).click();
  await expect(search).toHaveValue("");
  expect(requests).toHaveLength(0);
});
