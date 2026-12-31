import { expect, test, type Page } from "@playwright/test";

test.use({
  viewport: { width: 393, height: 852 },
  isMobile: true,
  hasTouch: true,
});

async function mediaPage(page: Page) {
  await page.route("**/__message_media_cache__", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html lang="zh"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
      :root{--muted:#777;--soft:#ededed}body{margin:0;padding:16px;font-family:Arial;background:#fafafa}button{padding:8px;margin:0 8px 10px 0}main{max-width:100%}
      </style></head><body><div id="app"></div><script type="module">
      import { createApp, h, ref, nextTick } from '/node_modules/.vite/deps/vue.js';
      import MessageMedia from '/src/components/MessageMedia.vue';
      const loaded = path => performance.getEntriesByType('resource').find(item => new URL(item.name).pathname === path)?.name || path;
      const { repository } = await import(loaded('/src/data/repositories/index.ts'));
      const { db } = await import(loaded('/src/data/db/index.ts'));
      await db.open();
      const attachments = [
        {id:'cache-landscape',kind:'image',name:'横图',mimeType:'image/png',size:0,width:240,height:160},
        {id:'cache-portrait',kind:'image',name:'竖图',mimeType:'image/png',size:0,width:160,height:640},
        {id:'cache-sticker',kind:'sticker',name:'表情',mimeType:'image/png',size:0,width:160,height:160},
      ];
      for (const item of attachments) {
        const canvas=document.createElement('canvas');canvas.width=item.width;canvas.height=item.height;
        const draw=canvas.getContext('2d');draw.fillStyle='#badbcc';draw.fillRect(0,0,item.width,item.height);
        draw.fillStyle='#376151';draw.fillRect(10,10,item.width-20,item.height-20);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        item.size=blob.size;await db.media.put({...item,blob,createdAt:1});
      }
      let reads=0,blocked=true,release;const gate=new Promise(resolve=>release=resolve);
      const originalGet=repository.getMedia.bind(repository);
      repository.getMedia=async id=>{reads++;if(blocked)await gate;return originalGet(id)};
      const created=[],revoked=[];const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
      URL.createObjectURL=blob=>{const url=create(blob);created.push(url);return url};
      URL.revokeObjectURL=url=>{revoked.push(url);revoke(url)};
      const visible=ref(true);
      createApp({setup(){return()=>h('main',[
        h('button',{onClick:async()=>{visible.value=!visible.value;await nextTick()}},'切换会话'),
        visible.value?h(MessageMedia,{attachments}):h('p','会话列表'),
        h('p',{id:'last-message'},'末条消息'),
      ])}}).mount('#app');
      window.mediaCacheProbe={
        stats:()=>({reads,created:created.length,revoked:revoked.length}),
        release:()=>{blocked=false;release()},
        rects:()=>[...document.querySelectorAll('.media-item')].map(node=>{const b=node.getBoundingClientRect();return {width:b.width,height:b.height}}),
        toggle:async()=>{visible.value=!visible.value;await nextTick()},
        mutate:async()=>{const old=await db.media.get('cache-landscape');await db.media.put({...old,blob:old.blob.slice(0,old.blob.size,'image/png'),createdAt:2})},
        close:()=>db.close(),
      };
      </script></body></html>`,
    }),
  );
  await page.goto("/__message_media_cache__");
  await expect(page.locator(".media-placeholder")).toHaveCount(3);
}

test("手机首次缩略图加载不改变占位尺寸，重进首帧复用原URL且不重读附件", async ({
  page,
}) => {
  await mediaPage(page);
  const before = await page.evaluate<{ width: number; height: number }[]>(
    "window.mediaCacheProbe.rects()",
  );
  expect(before[0]!.height).toBeCloseTo(before[0]!.width / 1.5, 1);
  expect(before[1]!.height).toBe(300);
  expect(before[2]).toEqual({ width: 150, height: 150 });
  const lastBefore = await page.locator("#last-message").boundingBox();
  await page.evaluate("window.mediaCacheProbe.release()");
  await expect(page.locator(".message-media img")).toHaveCount(3);
  await expect
    .poll(() =>
      page
        .locator(".message-media img")
        .evaluateAll((images) =>
          images.every(
            (node) =>
              (node as HTMLImageElement).complete &&
              (node as HTMLImageElement).naturalWidth > 0,
          ),
        ),
    )
    .toBe(true);
  expect(await page.evaluate("window.mediaCacheProbe.rects()")).toEqual(before);
  expect(await page.locator("#last-message").boundingBox()).toEqual(lastBefore);
  const sources = await page
    .locator(".message-media img")
    .evaluateAll((images) => images.map((node) => node.getAttribute("src")));
  await page.evaluate("window.mediaCacheProbe.toggle()");
  await expect(page.locator(".message-media")).toHaveCount(0);
  const reentry = await page.evaluate(async () => {
    const probe = (
      window as unknown as {
        mediaCacheProbe: {
          toggle(): Promise<void>;
          stats(): unknown;
          rects(): unknown;
        };
      }
    ).mediaCacheProbe;
    await probe.toggle();
    return {
      placeholders: document.querySelectorAll(".media-placeholder").length,
      sources: [...document.querySelectorAll(".message-media img")].map(
        (node) => node.getAttribute("src"),
      ),
      stats: probe.stats(),
      rects: probe.rects(),
    };
  });
  expect(reentry.placeholders).toBe(0);
  expect(reentry.sources).toEqual(sources);
  expect(reentry.stats).toEqual({ reads: 3, created: 3, revoked: 0 });
  expect(reentry.rects).toEqual(before);
  expect(await page.locator("#last-message").boundingBox()).toEqual(lastBefore);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/message-media-cache/reentry-393.png",
  });
});

test("修改附件只更新该图片，数据库关闭后移除所有旧URL并撤销引用", async ({
  page,
}) => {
  await mediaPage(page);
  await page.evaluate("window.mediaCacheProbe.release()");
  await expect(page.locator(".message-media img")).toHaveCount(3);
  const sources = await page
    .locator(".message-media img")
    .evaluateAll((images) => images.map((node) => node.getAttribute("src")));
  const before = await page.evaluate("window.mediaCacheProbe.rects()");
  await page.evaluate("window.mediaCacheProbe.mutate()");
  await expect
    .poll(async () =>
      page.locator(".message-media img").first().getAttribute("src"),
    )
    .not.toBe(sources[0]);
  const after = await page
    .locator(".message-media img")
    .evaluateAll((images) => images.map((node) => node.getAttribute("src")));
  expect(after.slice(1)).toEqual(sources.slice(1));
  expect(await page.evaluate("window.mediaCacheProbe.rects()")).toEqual(before);
  expect(await page.evaluate("window.mediaCacheProbe.stats()")).toEqual({
    reads: 4,
    created: 4,
    revoked: 1,
  });
  await page.evaluate("window.mediaCacheProbe.close()");
  await expect(page.locator(".message-media img")).toHaveCount(0);
  await expect(page.getByText("附件不可用", { exact: true })).toHaveCount(3);
  expect(await page.evaluate("window.mediaCacheProbe.stats()")).toEqual({
    reads: 4,
    created: 4,
    revoked: 4,
  });
});
