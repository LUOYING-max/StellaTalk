import { test, expect, type Locator, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

type DragOrigin = { x: number; y: number };

async function beginDrag(target: Locator): Promise<DragOrigin> {
  return target.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const origin = {
      x: bounds.left + bounds.width / 2,
      y: bounds.top + Math.min(bounds.height / 2, 120),
    };
    element.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerId: 17,
        pointerType: "touch",
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX: origin.x,
        clientY: origin.y,
      }),
    );
    return origin;
  });
}

async function moveDrag(
  target: Locator,
  origin: DragOrigin,
  dx: number,
  dy = 0,
) {
  await target.evaluate(
    (element, point) => {
      element.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          pointerId: 17,
          pointerType: "touch",
          isPrimary: true,
          button: 0,
          buttons: 1,
          clientX: point.x + point.dx,
          clientY: point.y + point.dy,
        }),
      );
    },
    { ...origin, dx, dy },
  );
}

async function releaseDrag(
  target: Locator,
  origin: DragOrigin,
  dx: number,
  dy = 0,
) {
  return target.evaluate(
    async (element, point) => {
      element.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          pointerId: 17,
          pointerType: "touch",
          isPrimary: true,
          button: 0,
          buttons: 0,
          clientX: point.x + point.dx,
          clientY: point.y + point.dy,
        }),
      );
      await Promise.resolve();
      return {
        connected: element.isConnected,
        closing:
          element
            .closest(".profile-drawer")
            ?.classList.contains("is-closing") || false,
      };
    },
    { ...origin, dx, dy },
  );
}

async function translatedX(target: Locator) {
  return target.evaluate((element) => {
    const transform = getComputedStyle(element).transform;
    return transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m41;
  });
}

async function afterPaint(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

async function waitForRest(page: Page) {
  await expect
    .poll(() => translatedX(page.locator(".page-swipe-current")))
    .toBeCloseTo(0, 0);
  await expect(page.locator(".page-swipe-neighbor")).toBeHidden();
}

async function visit(page: Page, path = "/chats") {
  if (page.url().startsWith(test.info().project.use.baseURL!)) {
    await page.evaluate((target) => {
      history.pushState({}, "", target);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  } else {
    await page.goto(path);
  }
  await expect
    .poll(() => {
      const url = new URL(page.url());
      return url.pathname + url.search;
    })
    .toBe(path);
  const titles: Record<string, string> = {
    "/chats": "聊天",
    "/spaces/new/edit": "编辑群聊",
    "/settings/connections": "连接管理",
    "/settings/personas": "AI 伙伴",
  };
  await expect(page).toHaveTitle(`${titles[path]} · 樱绊`);
  await expect(page.locator(".loading-state")).toHaveCount(0);
  await expect(page.locator("#main-content > *").first()).toBeVisible();
  await waitForRest(page);
}

async function swipe(
  page: Page,
  target: Locator,
  dx: number,
  dy = 0,
  pointerType = "touch",
) {
  await target.evaluate(
    (element, movement) => {
      const bounds = element.getBoundingClientRect();
      const x = bounds.left + bounds.width / 2;
      const y = bounds.top + Math.min(bounds.height / 2, 120);
      const event = {
        bubbles: true,
        cancelable: true,
        pointerId: 17,
        pointerType: movement.pointerType,
        isPrimary: true,
        button: 0,
      };
      element.dispatchEvent(
        new PointerEvent("pointerdown", {
          ...event,
          buttons: 1,
          clientX: x,
          clientY: y,
        }),
      );
      element.dispatchEvent(
        new PointerEvent("pointermove", {
          ...event,
          buttons: 1,
          clientX: x + movement.dx / 2,
          clientY: y + movement.dy / 2,
        }),
      );
      element.dispatchEvent(
        new PointerEvent("pointerup", {
          ...event,
          buttons: 0,
          clientX: x + movement.dx,
          clientY: y + movement.dy,
        }),
      );
    },
    { dx, dy, pointerType },
  );
  // Synthetic pointers have no trailing click; dispatch one to verify the guard.
  return page.locator(".app-shell").evaluate((element) => {
    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: 1,
    });
    element.dispatchEvent(click);
    return click.defaultPrevented;
  });
}

async function seedPrivateChat(page: Page) {
  await page.evaluate(async () => {
    const modulePath = "/src/data/db/index.ts";
    const { db } = await import(/* @vite-ignore */ modulePath);
    const now = Date.now();
    await db.personas.put({
      id: "swipe-persona",
      name: "手势伙伴",
      avatar: "手",
      description: "",
      systemPrompt: "浏览器手势回归",
      connectionId: "",
      model: "",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      createdAt: now,
      updatedAt: now,
    });
    await db.conversations.put({
      id: "swipe-chat",
      kind: "private",
      title: "手势伙伴",
      personaId: "swipe-persona",
      createdAt: now,
      lastMessageAt: now,
    });
    window.dispatchEvent(new Event("stellatalk:changed"));
  });
  await expect(
    page.locator('.recent-main[href="/chats/swipe-chat"]'),
  ).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
});

test("设置卡片和官方会话右滑返回父页，后台设置逐级返回", async ({ page }) => {
  await page.goto("/settings/data");
  await expect(page.locator(".settings-profile")).toBeVisible();
  const surface = page.locator("#main-content");
  for (const [selector, section] of [
    [".appearance-panel", "appearance"],
    [".chat-panel", "chat"],
    [".data-disclosure", "backup"],
    [".usage-disclosure", "diagnostics"],
    [".privacy-disclosure", "privacy"],
  ]) {
    await page.locator(`${selector} > summary`).click();
    await expect(page).toHaveURL(`/settings/data?section=${section}`);
    await expect(page.locator(".settings-subpage-heading")).toBeVisible();
    await swipe(page, surface, 140);
    await expect(page).toHaveURL(/\/settings\/data$/);
    await waitForRest(page);
    await expect(page.locator(".settings-profile")).toBeVisible();
  }
  await page.locator(".chat-panel > summary").click();
  await page.getByRole("button", { name: /后台与通知/ }).click();
  await expect(page).toHaveURL(/section=background$/);
  await swipe(page, surface, 140);
  await expect(page).toHaveURL(/section=chat$/);
  await waitForRest(page);
  await expect(page.locator("#save-history")).toBeVisible();
  await swipe(page, surface, 140);
  await expect(page).toHaveURL(/\/settings\/data$/);
  await waitForRest(page);
  await page.getByRole("button", { name: "联系官方", exact: true }).click();
  await expect(page).toHaveURL(/\/chats\/official-feedback$/);
  await expect(page.locator(".feedback-scroll")).toBeVisible();
  await swipe(page, surface, 140);
  await expect(page).toHaveURL(/\/settings\/data$/);
  await waitForRest(page);
  await expect(page.locator(".settings-profile")).toBeVisible();
});

test("手机依次滑动四个主页，个人面板可右滑打开左滑关闭且无叉号", async ({
  page,
}) => {
  await visit(page);
  const surface = page.locator("#main-content");
  for (const path of [
    "/chats?panel=contacts",
    "/settings/computer",
    "/moments",
  ]) {
    const compatibilityClickPrevented = await swipe(page, surface, -140);
    expect(compatibilityClickPrevented).toBe(true);
    await expect
      .poll(() => {
        const url = new URL(page.url());
        return url.pathname + url.search;
      })
      .toBe(path);
    await expect(page.locator("#main-content > *").first()).toBeVisible();
    await waitForRest(page);
  }
  await swipe(page, surface, -140);
  await expect(page).toHaveURL(/\/moments$/);
  await waitForRest(page);
  for (const path of [
    "/settings/computer",
    "/chats?panel=contacts",
    "/chats",
  ]) {
    await swipe(page, surface, 140);
    await expect
      .poll(() => {
        const url = new URL(page.url());
        return url.pathname + url.search;
      })
      .toBe(path);
    await expect(page.locator("#main-content > *").first()).toBeVisible();
    await waitForRest(page);
  }
  await swipe(page, surface, 140);
  const profile = page.locator(".profile-drawer");
  await expect(profile).toBeVisible();
  await expect(profile).not.toHaveClass(/is-opening/);
  await expect(profile).toBeFocused();
  await expect(page).toHaveURL(/\/chats$/);
  await expect(profile.locator(".profile-close")).toHaveCount(0);
  await expect(profile.locator(".profile-dismiss")).toHaveCSS(
    "clip-path",
    "inset(50%)",
  );
  await swipe(page, profile.locator(".profile-cover"), -140);
  await expect(profile).toHaveCount(0);
  await expect(page).toHaveURL(/\/chats$/);
  await swipe(page, surface, 140);
  await expect(profile).toBeVisible();
  await expect(profile).not.toHaveClass(/is-opening/);
  await expect(profile).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(profile).toHaveCount(0);
  await page.locator(".mobile-new-chat").click();
  const picker = page.getByRole("dialog", { name: "新建聊天", exact: true });
  await expect(picker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
});

test("纵向滚动、短滑、鼠标、输入框、弹窗和嵌套编辑页不会触发切页", async ({
  page,
}) => {
  await visit(page);
  const surface = page.locator("#main-content");
  for (const [dx, dy, pointerType] of [
    [20, 140, "touch"],
    [-20, -140, "touch"],
    [-40, 0, "touch"],
    [-140, 0, "mouse"],
  ] as const) {
    await swipe(page, surface, dx, dy, pointerType);
    await expect(page).toHaveURL(/\/chats$/);
    await expect(page.locator(".profile-drawer")).toHaveCount(0);
    await waitForRest(page);
  }
  const search = page.getByRole("searchbox", { name: "搜索对话", exact: true });
  await search.fill("保留搜索文字");
  await swipe(page, search, -140);
  await expect(page).toHaveURL(/\/chats$/);
  await waitForRest(page);
  await expect(search).toHaveValue("保留搜索文字");
  await search.clear();
  const newChat = page.locator(".mobile-new-chat");
  await swipe(page, newChat, -140);
  await expect(page).toHaveURL(/\/chats$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await newChat.click();
  const picker = page.getByRole("dialog", { name: "新建聊天", exact: true });
  await expect(picker).toBeVisible();
  await swipe(page, picker, -140);
  await swipe(page, surface, -140);
  await expect(page).toHaveURL(/\/chats$/);
  await expect(picker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await visit(page, "/spaces/new/edit");
  const groupName = page.getByLabel("群聊名称", { exact: false });
  await groupName.fill("不能因滑动丢失的草稿");
  for (const dx of [-140, 140]) {
    await swipe(page, page.locator(".page-heading"), dx);
    await expect(page).toHaveURL(/\/spaces\/new\/edit$/);
    await expect(groupName).toHaveValue("不能因滑动丢失的草稿");
  }
  await visit(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await swipe(page, surface, -140);
  await expect(page).toHaveURL(/\/chats$/);
});

test("会话行左右切页，长按菜单管理会话，私聊仅在消息区域右滑返回", async ({
  page,
}) => {
  await visit(page);
  await seedPrivateChat(page);
  const row = page.locator(".recent-row").filter({ hasText: "手势伙伴" });
  const link = row.locator(".recent-main");
  await swipe(page, link, 140);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page).toHaveURL(/\/chats$/);
  await expect(page.locator(".profile-drawer")).toBeVisible();
  await expect(page.locator(".profile-drawer")).not.toHaveClass(/is-opening/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".profile-drawer")).toHaveCount(0);
  await swipe(page, link, -140);
  await expect(page).toHaveURL(/\/chats\?panel=contacts$/);
  await waitForRest(page);
  await swipe(page, page.locator("#main-content"), 140);
  await expect(page).toHaveURL(/\/chats$/);
  await waitForRest(page);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(row.locator(".delete-chat")).toHaveCount(0);
  await link.click({ button: "right" });
  await page.getByRole("menuitem", { name: "置顶", exact: true }).click();
  await expect(row.getByLabel("已置顶", { exact: true })).toBeVisible();
  await link.click({ button: "right" });
  await page.getByRole("menuitem", { name: "标为未读", exact: true }).click();
  await expect(row.getByLabel("未读消息", { exact: true })).toBeVisible();
  await page.reload();
  await expect(row.getByLabel("已置顶", { exact: true })).toBeVisible();
  await expect(row.getByLabel("未读消息", { exact: true })).toBeVisible();
  await link.click({ button: "right" });
  await page.getByRole("menuitem", { name: "取消置顶", exact: true }).click();
  await expect(row.getByLabel("已置顶", { exact: true })).toHaveCount(0);
  await link.click();
  await expect(page).toHaveURL(/\/chats\/swipe-chat$/);
  await expect(page.getByLabel("未读消息", { exact: true })).toHaveCount(0);
  const navigation = page.getByRole("navigation", { name: "移动端导航" });
  await expect(navigation).toBeHidden();
  const composer = page.getByRole("textbox", { name: "聊天消息", exact: true });
  await composer.fill("输入区域的横滑不会退出聊天");
  await swipe(page, composer, 140);
  await expect(page).toHaveURL(/\/chats\/swipe-chat$/);
  await expect(composer).toHaveValue("输入区域的横滑不会退出聊天");
  const messages = page.locator(".messages-scroll");
  await swipe(page, messages, -140);
  await expect(page).toHaveURL(/\/chats\/swipe-chat$/);
  await swipe(page, messages, 20, 140);
  await expect(page).toHaveURL(/\/chats\/swipe-chat$/);
  await swipe(page, messages, 140);
  await expect(page).toHaveURL(/\/chats$/);
  await expect(navigation).toBeVisible();
  await waitForRest(page);
  const hold = {
    pointerId: 41,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: 120,
    clientY: 180,
  };
  await link.dispatchEvent("pointerdown", hold);
  await expect(page.getByRole("menu")).toBeVisible();
  await link.dispatchEvent("pointerup", hold);
  await link.evaluate((element) =>
    element.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
    ),
  );
  await expect(page).toHaveURL(/\/chats$/);
  await page.getByRole("menuitem", { name: "删除", exact: true }).click();
  const confirmation = page.getByRole("dialog", {
    name: "删除聊天",
    exact: true,
  });
  await expect(confirmation).toBeVisible();
  await swipe(page, page.locator("#main-content"), -140);
  await expect(page).toHaveURL(/\/chats$/);
  await confirmation
    .getByRole("button", { name: "删除对话", exact: true })
    .click();
  await expect(confirmation).toHaveCount(0);
  await expect(row).toHaveCount(0);
  await expect(page).toHaveURL(/\/chats$/);
  await expect(page.locator(".profile-drawer")).toHaveCount(0);
});

test("联系人整行切至动态，连接管理与伙伴设置保留当前表单", async ({ page }) => {
  await visit(page);
  await seedPrivateChat(page);
  await swipe(page, page.locator("#main-content"), -140);
  await expect(page).toHaveURL(/\/chats\?panel=contacts$/);
  await waitForRest(page);
  const contact = page.locator(".contacts-list .contact-row").filter({
    hasText: "手势伙伴",
  });
  await expect(contact).toBeVisible();
  expect(await swipe(page, contact.locator("strong"), -140)).toBe(true);
  await expect(page).toHaveURL(/\/settings\/computer$/);
  await waitForRest(page);
  for (const path of ["/settings/connections", "/settings/personas"]) {
    await visit(page, path);
    expect(await swipe(page, page.locator("#main-content"), 140)).toBe(false);
    await expect(page).toHaveURL(new RegExp(path + "$"));
    await waitForRest(page);
  }
});

test("按住时真实邻页跟随位移且不可交互，短拖回弹后再长拖切页", async ({
  page,
}) => {
  await visit(page);
  await seedPrivateChat(page);
  const surface = page.locator("#main-content");
  const current = page.locator(".page-swipe-current");
  const neighbor = page.locator(".page-swipe-neighbor");
  const origin = await beginDrag(surface);
  await moveDrag(surface, origin, -48);
  await afterPaint(page);
  await expect.poll(() => translatedX(current)).toBeCloseTo(-48, 0);
  const width = await page
    .locator(".page-swipe-viewport")
    .evaluate((el) => el.clientWidth);
  await expect.poll(() => translatedX(neighbor)).toBeCloseTo(width - 48, 0);
  await expect(neighbor).toBeVisible();
  await expect(neighbor).toHaveAttribute("aria-hidden", "true");
  await expect(neighbor).toHaveAttribute("inert", "");
  expect(await neighbor.evaluate((el) => (el as HTMLElement).inert)).toBe(true);
  await expect(neighbor.locator(".contacts-area")).toHaveCount(1);
  await expect(neighbor.locator(".contacts-list")).toContainText("手势伙伴");
  await neighbor
    .locator(".contact-row")
    .first()
    .evaluate((el) => el.focus());
  expect(
    await page.evaluate(
      () => !!document.activeElement?.closest(".page-swipe-neighbor"),
    ),
  ).toBe(false);
  await expect(page).toHaveURL(/\/chats$/);

  await releaseDrag(surface, origin, -48);
  await waitForRest(page);
  await expect(page).toHaveURL(/\/chats$/);
  await expect(current).toHaveCSS("transform", "none");
  const next = await beginDrag(surface);
  await moveDrag(surface, next, -130);
  await afterPaint(page);
  await expect.poll(() => translatedX(current)).toBeCloseTo(-130, 0);
  await expect(page).toHaveURL(/\/chats$/);
  await releaseDrag(surface, next, -130);
  await expect(page).toHaveURL(/\/chats\?panel=contacts$/);
  await waitForRest(page);
  await expect(page.locator("#main-content .contacts-list")).toContainText(
    "手势伙伴",
  );
});

test("首页右拖按进度展开个人主页，完成后接管焦点且左滑先动画再关闭", async ({
  page,
}) => {
  await visit(page);
  const surface = page.locator("#main-content");
  const opener = page.locator(".mobile-new-chat");
  await opener.focus();
  const origin = await beginDrag(surface);
  await moveDrag(surface, origin, 120);
  await afterPaint(page);
  const profile = page.locator(".profile-drawer");
  await expect(profile).toHaveClass(/is-opening/);
  const width = await profile.evaluate((el) => el.clientWidth);
  await expect.poll(() => translatedX(profile)).toBeCloseTo(120 - width, 0);
  const alpha = await page
    .locator(".profile-backdrop")
    .evaluate((el) =>
      Number(getComputedStyle(el).getPropertyValue("--profile-backdrop-alpha")),
    );
  expect(alpha).toBeGreaterThan(0);
  expect(alpha).toBeLessThan(1 / 3);
  await expect(opener).toBeFocused();
  await expect(profile).not.toHaveAttribute("aria-modal", "true");
  await expect(page).toHaveURL(/\/chats$/);
  await releaseDrag(surface, origin, 120);
  await expect(profile).not.toHaveClass(/is-opening/);
  await expect(profile).toBeFocused();
  await expect.poll(() => translatedX(profile)).toBeCloseTo(0, 0);
  const cover = profile.locator(".profile-cover");
  const closeOrigin = await beginDrag(cover);
  await moveDrag(cover, closeOrigin, -140);
  await afterPaint(page);
  await expect.poll(() => translatedX(profile)).toBeCloseTo(-140, 0);
  const release = await releaseDrag(cover, closeOrigin, -140);
  expect(release).toEqual({ connected: true, closing: true });
  await expect(profile).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(page).toHaveURL(/\/chats$/);
});

test("短距离快速轻扫按近段速度切页", async ({ page }) => {
  await visit(page);
  const surface = page.locator("#main-content");
  const distance = 60;
  const width = await surface.evaluate((el) => el.clientWidth);
  expect(distance).toBeLessThan(width * 0.22);
  await surface.evaluate(async (element, dx) => {
    const started = performance.now();
    const box = element.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + Math.min(box.height / 2, 120);
    const common = {
      bubbles: true,
      cancelable: true,
      pointerId: 31,
      pointerType: "touch",
      isPrimary: true,
      button: 0,
      clientY: y,
    };
    const down = new PointerEvent("pointerdown", {
      ...common,
      buttons: 1,
      clientX: x,
    });
    Object.defineProperty(down, "timeStamp", { value: started });
    element.dispatchEvent(down);
    for (let step = 1; step <= 3; step++) {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      const event = new PointerEvent(step === 3 ? "pointerup" : "pointermove", {
        ...common,
        buttons: step === 3 ? 0 : 1,
        clientX: x - (dx * step) / 3,
      });
      // Model a 48ms hardware flick independently of the runner's frame rate.
      Object.defineProperty(event, "timeStamp", { value: started + step * 16 });
      element.dispatchEvent(event);
    }
  }, distance);
  await expect(page).toHaveURL(/\/chats\?panel=contacts$/);
  await waitForRest(page);
});

test("浏览器原生触摸输入在 pan-y 页面持续跟手而不被 pointercancel 中断", async ({
  page,
  context,
}) => {
  await visit(page);
  await seedPrivateChat(page);
  const surface = page.locator("#main-content");
  expect(
    await surface.evaluate((el) => getComputedStyle(el).touchAction),
  ).toContain("pan-y");
  const origin = await page.locator(".recent-main").evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.left + box.width * 0.8, y: box.top + box.height / 2 };
  });
  const observed = await page.evaluateHandle(() => {
    const events: { type: string; trusted: boolean; pointerType: string }[] =
      [];
    const record = (event: Event) => {
      const pointer = event as PointerEvent;
      if (pointer.pointerType === "touch")
        events.push({
          type: event.type,
          trusted: event.isTrusted,
          pointerType: pointer.pointerType,
        });
    };
    const types = [
      "pointerdown",
      "pointermove",
      "pointerup",
      "pointercancel",
      "gotpointercapture",
      "lostpointercapture",
    ];
    for (const type of types) window.addEventListener(type, record, true);
    return {
      events,
      dispose: () => {
        for (const type of types)
          window.removeEventListener(type, record, true);
      },
    };
  });
  const cdp = await context.newCDPSession(page);
  try {
    await cdp.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 5,
    });
    const touch = async (type: "touchStart" | "touchMove", dx: number) => {
      await cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: [
          {
            x: origin.x + dx,
            y: origin.y,
            id: 1,
            radiusX: 6,
            radiusY: 6,
            force: 0.7,
          },
        ],
      });
    };
    await touch("touchStart", 0);
    await page.waitForTimeout(16);
    await touch("touchMove", -32);
    // A slow row drag must cancel its 550ms long press before pointer capture.
    await page.waitForTimeout(600);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await touch("touchMove", -80);
    await afterPaint(page);
    await expect
      .poll(() => translatedX(page.locator(".page-swipe-current")))
      .toBeLessThan(-50);
    await expect(
      page.locator(".page-swipe-neighbor .contacts-list"),
    ).toContainText("手势伙伴");
    await expect(page).toHaveURL(/\/chats$/);
    await touch("touchMove", -140);
    await page.waitForTimeout(16);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(page).toHaveURL(/\/chats\?panel=contacts$/);
    await waitForRest(page);
    const events = await observed.evaluate((state) => state.events);
    expect(events.some((event) => event.type === "pointerdown")).toBe(true);
    expect(events.some((event) => event.type === "pointermove")).toBe(true);
    expect(events.some((event) => event.type === "pointerup")).toBe(true);
    expect(events.some((event) => event.type === "lostpointercapture")).toBe(
      true,
    );
    expect(events.every((event) => event.trusted)).toBe(true);
    expect(events.filter((event) => event.type === "pointercancel")).toEqual(
      [],
    );
  } finally {
    await observed.evaluate((state) => state.dispose());
    await observed.dispose();
    await cdp
      .send("Input.dispatchTouchEvent", {
        type: "touchCancel",
        touchPoints: [],
      })
      .catch(() => {});
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await cdp.detach();
  }
});
