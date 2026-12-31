import { expect, test, type CDPSession, type Page } from "@playwright/test";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

async function previewPage(page: Page) {
  await page.route("**/__media_preview_component__", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html lang="zh"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="app"></div><script type="module">
        import { createApp, h, ref } from '/node_modules/.vite/deps/vue.js';
        import MediaPreview from '/src/components/MediaPreview.vue';
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 640;
        const context = canvas.getContext('2d');
        context.fillStyle = '#d9eadf'; context.fillRect(0, 0, 640, 640);
        context.fillStyle = '#34654b'; context.fillRect(180, 180, 280, 280);
        const source = canvas.toDataURL('image/png');
        const blob = await (await fetch(source)).blob();
        createApp({ setup() {
          const open = ref(false);
          return () => h('main', { style: 'padding:20px' }, [
            h('button', { onClick: () => open.value = true }, '打开图片'),
            open.value ? h(MediaPreview, {
              attachment: { id: 'photo', kind: 'image', name: '测试图片.png', mimeType: 'image/png', size: blob.size, width: 640, height: 640 },
              source, blob, onClose: () => open.value = false,
            }) : null,
          ]);
        }}).mount('#app');
      </script></body></html>`,
    }),
  );
  await page.goto("/__media_preview_component__");
  await expect(
    page.getByRole("button", { name: "打开图片", exact: true }),
  ).toBeVisible();
}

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

test("双指放大只改变图片，预览工具栏和关闭后的页面保持原尺寸", async ({
  page,
  context,
}) => {
  await previewPage(page);
  const open = page.getByRole("button", { name: "打开图片", exact: true });
  const originalButton = await open.boundingBox();
  await open.click();
  const preview = page.getByRole("dialog", { name: "图片预览", exact: true });
  const image = preview.locator(".media-full-preview");
  await expect(preview).toBeVisible();
  await expect
    .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBe(640);
  await expect(preview).toHaveCSS("touch-action", "none");
  const close = preview.getByRole("button", {
    name: "关闭图片预览",
    exact: true,
  });
  const originalClose = await close.boundingBox();
  const stage = await preview.locator(".media-viewer-stage").boundingBox();
  expect(stage).not.toBeNull();
  const center = {
    x: stage!.x + stage!.width / 2,
    y: stage!.y + stage!.height / 2,
  };
  const points = (distance: number) => [
    { x: center.x - distance, y: center.y },
    { x: center.x + distance, y: center.y },
  ];
  const cdp = await context.newCDPSession(page);
  try {
    await touch(cdp, "touchStart", points(40));
    for (let step = 1; step <= 10; step++) {
      await page.waitForTimeout(24);
      await touch(cdp, "touchMove", points(40 + step * 8));
    }
    await touch(cdp, "touchEnd", []);
    await expect
      .poll(() =>
        image.evaluate(
          (node) => new DOMMatrix(getComputedStyle(node).transform).a,
        ),
      )
      .toBeGreaterThan(2);
    expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
    expect(await close.boundingBox()).toEqual(originalClose);
    expect(await preview.boundingBox()).toEqual({
      x: 0,
      y: 0,
      width: 390,
      height: 844,
    });
    await page.screenshot({
      path: "artifacts/media-preview/pinch-image-only.png",
    });
    await close.click();
    await expect(preview).toHaveCount(0);
    expect(await open.boundingBox()).toEqual(originalButton);
    expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
    await open.click();
    await expect(image).toBeVisible();
    await expect
      .poll(() =>
        image.evaluate(
          (node) => new DOMMatrix(getComputedStyle(node).transform).a,
        ),
      )
      .toBe(1);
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
