import { expect, test, type Locator, type Page } from "@playwright/test";

const pickerFixture = `<!doctype html><html lang="zh"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="app"></div><script type="module">
import {createApp,h,ref} from '/node_modules/.vite/deps/vue.js';
import '/src/app/theme.css';
import PersonalityPresetPicker from '/src/components/PersonalityPresetPicker.vue';
import OcTagLibrary from '/src/components/OcTagLibrary.vue';
import {personalities} from '/src/data/personalities.ts';
const originalFetch=window.fetch.bind(window);
window.fetch=(input,options)=>String(input).includes('/catalog/personalities/manifest.json')?Promise.resolve(new Response(JSON.stringify({version:1,items:personalities}),{headers:{'content-type':'application/json'}})):originalFetch(input,options);
const personality=ref('xixi'),tags=ref([]);
createApp({setup(){return()=>h('main',{style:'max-width:440px;margin:24px auto;padding:0 16px;display:grid;gap:12px'},[
h(PersonalityPresetPicker,{modelValue:personality.value,onApply:value=>personality.value=value}),
h(OcTagLibrary,{modelValue:tags.value,'onUpdate:modelValue':value=>tags.value=value}),
])}}).mount('#app');
</script></body></html>`;

async function fixture(page: Page, theme: string) {
  await page.addInitScript((theme) => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.theme = theme;
    });
  }, theme);
  await page.route("**/__picker_mobile_layout__", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: pickerFixture,
    }),
  );
  await page.goto("/__picker_mobile_layout__");
  await expect(
    page.getByRole("button", { name: "选择基础性格", exact: true }),
  ).toBeVisible();
}

async function fit(page: Page, dialog: Locator, scrollSelector: string) {
  const box = await dialog.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
  await expect(dialog.getByRole("button", { name: /^应用/ })).toBeInViewport();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  expect(
    await dialog.locator(scrollSelector).evaluate((node) => node.clientHeight),
  ).toBeGreaterThan(100);
  expect(
    await dialog
      .locator(".dialog-body")
      .evaluate((node) => getComputedStyle(node).overflowY),
  ).toBe("hidden");
}

for (const viewport of [
  { width: 320, height: 640, theme: "light" },
  { width: 393, height: 852, theme: "light" },
  { width: 393, height: 852, theme: "dark" },
  { width: 1280, height: 900, theme: "light" },
]) {
  test(`${viewport.width}px ${viewport.theme} 选择器：导航和底栏固定，选择、分组、预览与取消保留`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await fixture(page, viewport.theme);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page
      .getByRole("button", { name: "选择基础性格", exact: true })
      .click();
    const personality = page.getByRole("dialog", {
      name: "基础性格",
      exact: true,
    });
    await fit(page, personality, ".personality-picker-scroll");
    await expect(
      personality.getByRole("radio", { name: "汐汐", exact: true }),
    ).toBeChecked();
    const apply = personality.getByRole("button", { name: /^应用/ });
    const footer = await apply.boundingBox();
    await personality
      .locator(".personality-picker-scroll")
      .evaluate((node) => (node.scrollTop = node.scrollHeight));
    expect(await apply.boundingBox()).toEqual(footer);
    await personality.getByRole("button", { name: /^女频/ }).click();
    expect(
      await personality
        .locator(".personality-picker-scroll")
        .evaluate((node) => node.scrollTop),
    ).toBe(0);
    await personality
      .getByRole("radio", { name: "谢观澜", exact: true })
      .check();
    await personality.locator(".personality-preview summary").click();
    await expect(personality.locator(".personality-preview p")).toBeVisible();
    await fit(page, personality, ".personality-picker-scroll");
    await page.screenshot({
      path: `artifacts/picker-mobile-layout/${viewport.width}-${viewport.theme}-personality.png`,
    });
    await personality
      .getByRole("button", { name: "取消", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "选择基础性格", exact: true }),
    ).toContainText("汐汐");

    await page
      .getByRole("button", { name: "选择 OC 标签", exact: true })
      .click();
    const oc = page.getByRole("dialog", { name: "OC 标签库", exact: true });
    await fit(page, oc, ".oc-picker-scroll");
    await oc.getByRole("checkbox", { name: "三无", exact: true }).check();
    const selected = oc.getByRole("button", {
      name: "应用 1 个标签",
      exact: true,
    });
    const selectedBox = await selected.boundingBox();
    await oc
      .locator(".oc-picker-scroll")
      .evaluate((node) => (node.scrollTop = node.scrollHeight));
    expect(await selected.boundingBox()).toEqual(selectedBox);
    await oc.getByRole("button", { name: "幻想种族", exact: true }).click();
    expect(
      await oc.locator(".oc-picker-scroll").evaluate((node) => node.scrollTop),
    ).toBe(0);
    await expect(oc.locator(".oc-group-heading").first()).toContainText(
      "亚人娘",
    );
    await oc.getByRole("checkbox", { name: "猫娘", exact: true }).check();
    await oc.locator(".oc-definition summary").click();
    await expect(oc.locator(".oc-definition p")).toBeVisible();
    await fit(page, oc, ".oc-picker-scroll");
    await page.screenshot({
      path: `artifacts/picker-mobile-layout/${viewport.width}-${viewport.theme}-oc.png`,
    });
    await oc
      .getByRole("button", { name: "应用 2 个标签", exact: true })
      .click();
    await expect(page.locator(".oc-library-entry")).toContainText("已选 2");
    expect(errors).toEqual([]);
  });
}
