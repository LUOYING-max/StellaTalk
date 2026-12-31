import { expect, test, type Page } from "@playwright/test";
import { scannerFixtureRaw } from "../fixtures/qr-scanner";

// A real canvas MediaStream keeps HTMLVideoElement playback, pixel capture,
// and jsQR decoding intact. Only the physical camera/permission prompt is replaced.
async function scannerPage(
  page: Page,
  mode: "qr" | "blank" | "pending" | "denied",
) {
  await page.route("**/__qr_scanner_component__", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html lang="zh"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/src/app/theme.css"></head><body><div id="scanner"></div><script type="module">
      import { createApp, h, ref } from '/node_modules/.vite/deps/vue.js';
      import Dialog from '/src/components/QrScannerDialog.vue';
      import { scannerFixture } from '/tests/fixtures/qr-scanner.ts';
      const fixture = window.qrScannerFixture = { requests: 0, scans: 0, manual: 0, closed: 0 };
      const mode = ${JSON.stringify(mode)};
      function camera() {
        const pixels = scannerFixture();
        const canvas = document.createElement('canvas');
        canvas.width = pixels.width; canvas.height = pixels.height;
        const context = canvas.getContext('2d');
        const stream = canvas.captureStream(0);
        fixture.stream = stream;
        function paint() {
          if (stream.getVideoTracks()[0].readyState === 'ended') return;
          if (mode === 'qr') context.putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0);
          else { context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); }
          stream.getVideoTracks()[0].requestFrame();
          requestAnimationFrame(paint);
        }
        paint();
        return stream;
      }
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async (constraints) => {
        fixture.requests++; fixture.constraints = constraints;
        if (mode === 'denied') throw new DOMException('denied', 'NotAllowedError');
        if (mode === 'pending') return await new Promise((resolve) => { fixture.resolve = () => resolve(camera()); });
        return camera();
      }});
      createApp({ setup() {
        const open = ref(true);
        return () => h(Dialog, { open: open.value,
          onScan(raw) { fixture.scans++; fixture.raw = raw; open.value = false; },
          onClose() { fixture.closed++; open.value = false; },
          onManual() { fixture.manual++; open.value = false; }
        });
      }}).mount('#scanner');
    </script></body></html>`,
    }),
  );
  await page.goto("/__qr_scanner_component__");
  await expect(
    page.getByRole("heading", { name: "扫描主机二维码" }),
  ).toBeVisible();
}

async function snapshot(page: Page) {
  return page.evaluate(() => {
    const fixture = (
      window as unknown as {
        qrScannerFixture: {
          requests: number;
          scans: number;
          manual: number;
          closed: number;
          raw?: string;
          constraints?: MediaStreamConstraints;
          stream?: MediaStream;
        };
      }
    ).qrScannerFixture;
    return {
      requests: fixture.requests,
      scans: fixture.scans,
      manual: fixture.manual,
      closed: fixture.closed,
      raw: fixture.raw,
      constraints: fixture.constraints,
      tracks:
        fixture.stream?.getTracks().map((track) => track.readyState) ?? [],
    };
  });
}

test("扫码按钮才开启相机，真实视频像素通过 jsQR 识别一次后停止全部轨道", async ({
  page,
}) => {
  await scannerPage(page, "qr");
  expect((await snapshot(page)).requests).toBe(0);
  await page.getByRole("button", { name: "开启相机" }).click();
  await expect.poll(async () => (await snapshot(page)).scans).toBe(1);
  const result = await snapshot(page);
  expect(result.raw).toBe(scannerFixtureRaw);
  expect(result.requests).toBe(1);
  expect(result.constraints).toMatchObject({
    audio: false,
    video: { facingMode: { ideal: "environment" } },
  });
  expect(result.tracks).toEqual(["ended"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.waitForTimeout(200);
  expect((await snapshot(page)).scans).toBe(1);
});

test("取消等待授权后，迟到的真实 MediaStream 立即关闭", async ({ page }) => {
  await scannerPage(page, "pending");
  await page.getByRole("button", { name: "开启相机" }).click();
  await expect(page.getByRole("button", { name: "等待授权…" })).toBeDisabled();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await page.evaluate(() =>
    (
      window as unknown as { qrScannerFixture: { resolve(): void } }
    ).qrScannerFixture.resolve(),
  );
  await expect
    .poll(async () => (await snapshot(page)).tracks)
    .toEqual(["ended"]);
  expect(await snapshot(page)).toMatchObject({
    requests: 1,
    scans: 0,
    closed: 1,
  });
});

test("扫码过程中切换手动输入会关闭真实视频流", async ({ page }) => {
  await scannerPage(page, "blank");
  await page.getByRole("button", { name: "开启相机" }).click();
  await expect(page.getByRole("status")).toContainText("将主机二维码放入框内");
  await page.getByRole("button", { name: "手动输入" }).click();
  expect(await snapshot(page)).toMatchObject({
    scans: 0,
    manual: 1,
    tracks: ["ended"],
  });
});

test("页面隐藏时立即关闭视频流，返回后不自动重新开相机", async ({ page }) => {
  await scannerPage(page, "blank");
  await page.getByRole("button", { name: "开启相机" }).click();
  await expect(page.getByRole("status")).toContainText("将主机二维码放入框内");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(page.getByRole("alert")).toContainText("扫描已暂停");
  expect(await snapshot(page)).toMatchObject({
    requests: 1,
    scans: 0,
    tracks: ["ended"],
  });
  await expect(page.getByRole("button", { name: "重新扫描" })).toBeEnabled();
});

test("拒绝授权显示中文提示并保留手动输入", async ({ page }) => {
  await scannerPage(page, "denied");
  await page.getByRole("button", { name: "开启相机" }).click();
  await expect(page.getByRole("alert")).toContainText("未获得相机权限");
  await page.getByRole("button", { name: "手动输入" }).click();
  expect(await snapshot(page)).toMatchObject({
    requests: 1,
    scans: 0,
    manual: 1,
  });
});
