import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";

test.use({
  viewport: { width: 390, height: 568 },
  isMobile: true,
  hasTouch: true,
});

async function touch(
  cdp: CDPSession,
  type: "touchStart" | "touchMove" | "touchEnd",
  points: { x: number; y: number }[],
) {
  await cdp.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: points.map((point, id) => ({
      ...point,
      id,
      radiusX: 6,
      radiusY: 6,
      force: 0.7,
    })),
  });
}

async function pinchOut(cdp: CDPSession, page: Page) {
  const point = { x: 195, y: 260 };
  const points = (distance: number) => [
    { x: point.x - distance, y: point.y },
    { x: point.x + distance, y: point.y },
  ];
  await touch(cdp, "touchStart", points(30));
  for (let step = 1; step <= 12; step++) {
    await page.waitForTimeout(24);
    await touch(cdp, "touchMove", points(30 + step * 8));
  }
  await touch(cdp, "touchEnd", []);
  await page.waitForTimeout(150);
}

for (const [label, path, scroller, heading] of [
  [
    "联系人",
    "/chats?panel=contacts",
    ".contacts-area",
    '.contact-section[aria-label="AI 伙伴"] h3',
  ],
  ["主机", "/settings/computer", "#main-content", ".host-heading h1"],
  ["设置", "/settings/data", "#main-content", ".settings-page-heading h1"],
] as const) {
  test(`${label}禁止双指和双击缩放并保留单指纵向滚动`, async ({
    page,
    context,
  }) => {
    await mockWorkspaceAccount(page);
    await page.goto(path);
    await expect(page.locator(".loading-state")).toHaveCount(0);
    const scrollSurface = page.locator(scroller);
    await expect(scrollSurface).toBeVisible();
    if (label === "联系人") {
      await page.evaluate(async () => {
        const modulePath = "/src/data/db/index.ts";
        const { db } = await import(/* @vite-ignore */ modulePath);
        const now = Date.now();
        await db.personas.bulkPut(
          Array.from({ length: 20 }, (_, index) => ({
            id: `zoom-persona-${index}`,
            name: `缩放测试伙伴 ${index + 1}`,
            avatar: "测",
            description: "",
            systemPrompt: "触摸缩放回归测试",
            connectionId: "",
            model: "",
            temperature: 0.7,
            maxOutputTokens: 1024,
            memoryEnabled: true,
            createdAt: now,
            updatedAt: now,
          })),
        );
        window.dispatchEvent(new Event("stellatalk:changed"));
      });
      await expect(page.locator(".contact-row")).toHaveCount(20);
    }
    const cdp = await context.newCDPSession(page);
    try {
      await pinchOut(cdp, page);
      expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
      await expect(page).toHaveURL(new RegExp(path.replace("?", "\\?") + "$"));

      const titleBox = await page.locator(heading).boundingBox();
      expect(titleBox).not.toBeNull();
      const titlePoint = {
        x: titleBox!.x + titleBox!.width / 2,
        y: titleBox!.y + titleBox!.height / 2,
      };
      for (let tap = 0; tap < 2; tap++) {
        await touch(cdp, "touchStart", [titlePoint]);
        await touch(cdp, "touchEnd", []);
        await page.waitForTimeout(80);
      }
      await page.waitForTimeout(350);
      expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);

      expect(
        await scrollSurface.evaluate(
          (element) => element.scrollHeight > element.clientHeight,
        ),
      ).toBe(true);
      await touch(cdp, "touchStart", [{ x: 195, y: 380 }]);
      for (let step = 1; step <= 10; step++) {
        await page.waitForTimeout(24);
        await touch(cdp, "touchMove", [{ x: 195, y: 380 - step * 18 }]);
      }
      await touch(cdp, "touchEnd", []);
      await expect
        .poll(() => scrollSurface.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(50);
      expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
    } finally {
      await cdp
        .send("Input.dispatchTouchEvent", {
          type: "touchCancel",
          touchPoints: [],
        })
        .catch(() => {});
      await cdp.detach();
    }
  });
}
