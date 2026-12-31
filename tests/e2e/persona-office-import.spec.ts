import { mkdir, readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
  binaryDocFixture,
  docxFixture,
  pdfFixture,
} from "../fixtures/office-documents";
import { mockWorkspaceAccount } from "./workspace-account";

test.use({ viewport: { width: 320, height: 780 } });
test.setTimeout(150_000);
test.beforeEach(async ({ page }) => {
  await mockWorkspaceAccount(page);
  await page.goto("/settings/personas", { waitUntil: "domcontentloaded" });
  const create = page.getByRole("button", { name: "创建伙伴", exact: true });
  await expect(create).toBeVisible({ timeout: 90_000 });
  await create.click();
  await page.getByLabel("伙伴的名字", { exact: true }).fill("文档导入伙伴");
  await page.getByRole("tab", { name: "记忆", exact: true }).click();
  await page.getByRole("button", { name: "编辑长期记忆", exact: true }).click();
  await page.getByLabel("长期记忆", { exact: true }).fill("原有记忆");
});

test("320px 实际 PDF、DOCX、二进制 DOC 与 RTF 追加到草稿，均在本机解析", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (request) => {
    if (
      request.resourceType() === "fetch" &&
      !request.url().startsWith(`${new URL(page.url()).origin}/`) &&
      !request.url().includes("/api/v1/")
    )
      external.push(request.url());
  });
  const memory = page.getByLabel("长期记忆", { exact: true });
  const input = page.getByLabel("本地记忆文档", { exact: true });
  for (const extension of [".pdf", ".docx", ".doc", ".rtf"])
    await expect(input).toHaveAttribute(
      "accept",
      new RegExp(extension.replace(".", "\\.")),
    );
  let expected = "原有记忆";
  for (const item of [
    {
      name: "记忆.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(pdfFixture()),
      text: "Memory from PDF",
    },
    {
      name: "性格.docx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from(
        docxFixture("<w:p><w:r><w:t>来自 DOCX 的记忆</w:t></w:r></w:p>"),
      ),
      text: "来自 DOCX 的记忆",
    },
    {
      name: "旧记忆.doc",
      mimeType: "application/msword",
      buffer: Buffer.from(binaryDocFixture("来自 DOC 的记忆\r")),
      text: "来自 DOC 的记忆",
    },
    {
      name: "实际文档.docx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: await readFile("tests/fixtures/documents/memory.docx"),
      text: "来自真实 DOCX 的记忆\n生日\t五月一日",
    },
    {
      name: "真实旧文档.doc",
      mimeType: "application/msword",
      buffer: await readFile("tests/fixtures/documents/simple.doc"),
      text: null,
    },
    {
      name: "记忆.rtf",
      mimeType: "application/rtf",
      buffer: Buffer.from(String.raw`{\rtf1\ansi RTF memory}`),
      text: "RTF memory",
    },
  ]) {
    await input.setInputFiles({
      name: item.name,
      mimeType: item.mimeType,
      buffer: item.buffer,
    });
    if (item.text) {
      expected += `\n\n${item.text}`;
      await expect(memory).toHaveValue(expected, { timeout: 60_000 });
    } else {
      await expect
        .poll(() => memory.inputValue())
        .toContain("This is a simple file");
      expected = await memory.inputValue();
    }
  }
  expect(external).toEqual([]);
  await expect(page.getByLabel("文档导入说明")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "下载记忆模板", exact: true }),
  ).toBeVisible();
  const width = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(width.scroll).toBeLessThanOrEqual(width.width + 1);
  await mkdir("artifacts/persona-office-import", { recursive: true });
  await page.screenshot({
    path: "artifacts/persona-office-import/word-pdf-memory-320.png",
    fullPage: true,
  });
  await page
    .locator(".document-heading")
    .getByRole("button", { name: "完成", exact: true })
    .click();
  await expect(page.getByLabel("伙伴的名字", { exact: true })).toHaveValue(
    "文档导入伙伴",
  );
});

test("空文字、过多页和损坏文件均给出明确提示并保留原稿", async ({ page }) => {
  const memory = page.getByLabel("长期记忆", { exact: true });
  const input = page.getByLabel("本地记忆文档", { exact: true });
  for (const item of [
    {
      name: "密码.pdf",
      buffer: await readFile("tests/fixtures/documents/password.pdf"),
      error: "加密的 PDF",
    },
    {
      name: "扫描件.pdf",
      buffer: Buffer.from(pdfFixture("")),
      error: "没有可提取的文字",
    },
    {
      name: "过多页.pdf",
      buffer: Buffer.from(pdfFixture("Page", 201)),
      error: "不能超过 200 页",
    },
    {
      name: "损坏.pdf",
      buffer: Buffer.from("%PDF-1.4 broken"),
      error: "PDF 文档损坏",
    },
    {
      name: "损坏.docx",
      buffer: Buffer.from("broken"),
      error: "Word 文档损坏",
    },
    {
      name: "非RTF.rtf",
      buffer: Buffer.from("plain text"),
      error: "Word 文档损坏",
    },
  ]) {
    await input.setInputFiles({
      name: item.name,
      mimeType: "application/octet-stream",
      buffer: item.buffer,
    });
    await expect(
      page.locator(".persona-document-page").getByRole("alert"),
    ).toContainText(item.error, { timeout: 30_000 });
    await expect(memory).toHaveValue("原有记忆");
  }
});
