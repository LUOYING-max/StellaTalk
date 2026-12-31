import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import * as CFB from "cfb";
import {
  readMemoryDocument,
  MAX_OFFICE_FILE_BYTES,
} from "../src/core/memory/document";
import {
  extractBinaryDocText,
  extractDocxText,
} from "../src/core/memory/word-document";
import { binaryDocFixture, docxFixture } from "./fixtures/office-documents";

function file(name: string, bytes: Uint8Array): File {
  return {
    name,
    size: bytes.byteLength,
    arrayBuffer: async () => Uint8Array.from(bytes).buffer,
  } as File;
}

describe("本地 Word 文档提取", () => {
  it("DOCX 提取正文段落、表格、换行，忽略删除内容和域代码", async () => {
    const bytes = docxFixture(
      "<w:p><w:r><w:t>温柔的伙伴</w:t><w:tab/><w:t>一起看樱花</w:t><w:br/><w:t>下一行</w:t></w:r><w:del><w:r><w:t>已删除</w:t></w:r></w:del><w:r><w:instrText>HYPERLINK evil</w:instrText></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>名字</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>小樱</w:t></w:r></w:p></w:tc></w:tr></w:tbl>",
    );
    await expect(readMemoryDocument(file("伙伴.DOCX", bytes))).resolves.toEqual(
      { kind: "text", text: "温柔的伙伴\t一起看樱花\n下一行\n名字\t小樱" },
    );
  });
  it("拒绝坏 ZIP、缺少正文、恶意实体、过大展开和超长文本", () => {
    for (const bytes of [
      strToU8("broken zip"),
      zipSync({ "word/other.xml": strToU8("ignored") }),
      zipSync({
        "word/document.xml": strToU8(
          '<!DOCTYPE x [<!ENTITY e "bad">]><w:document/>',
        ),
      }),
      zipSync({
        "word/document.xml": strToU8("x".repeat(4 * 1024 * 1024 + 1)),
      }),
      docxFixture(`<w:p><w:r><w:t>${"x".repeat(100001)}</w:t></w:r></w:p>`),
    ])
      expect(() => extractDocxText(bytes)).toThrow();
  });
  it("真正解析二进制 DOC 的 Unicode 与压缩片段，不扫描无关流", async () => {
    await expect(
      readMemoryDocument(
        file("记忆.doc", binaryDocFixture("我们一起看樱花\r记住生日\r")),
      ),
    ).resolves.toEqual({ kind: "text", text: "我们一起看樱花\n记住生日" });
    expect(
      extractBinaryDocText(binaryDocFixture("Plain \x93quoted\x94\r", true)),
    ).toBe("Plain “quoted”\n");
    expect(
      extractBinaryDocText(
        binaryDocFixture('Before \x13HYPERLINK "evil"\x14visible\x15 after\r'),
      ),
    ).toBe("Before visible after\n");
  });
  it("可以读取真实的 Apache POI Word 97 测试文档", () => {
    const bytes = readFileSync("tests/fixtures/documents/simple.doc");
    expect(extractBinaryDocText(bytes)).toContain("This is a simple file");
  });
  it("读取文档软件生成的 DOCX 正文和表格", () => {
    const text = extractDocxText(
      readFileSync("tests/fixtures/documents/memory.docx"),
    );
    expect(text.trim()).toBe("来自真实 DOCX 的记忆\n生日\t五月一日");
  });
  it("拒绝损坏、伪装和加密 DOC", async () => {
    await expect(
      readMemoryDocument(file("坏.doc", strToU8("unrelated binary"))),
    ).rejects.toThrow("Word 文档");
    const bytes = binaryDocFixture("你好\r");
    // Corrupt the container signature, without assuming stream sector offsets.
    bytes[0] = 0;
    expect(() => extractBinaryDocText(bytes)).toThrow();
    const encrypted = CFB.read(binaryDocFixture("secret"), { type: "array" });
    const stream = CFB.find(encrypted, "WordDocument")!;
    stream.content[11] = stream.content[11]! | 1;
    expect(() =>
      extractBinaryDocText(
        new Uint8Array(CFB.write(encrypted, { type: "array" })),
      ),
    ).toThrow("加密");
  });
  it("兼容 HTML 伪装 DOC；实体按文字读取，不加载脚本或图片", async () => {
    const html =
      '<html><head><meta charset="utf-8"><style>bad</style></head><body><p>记住 &lt;script&gt; 是文字</p><script>alert(1)</script><img src="https://invalid.test/x"><p>生日 &amp; 喜好</p></body></html>';
    await expect(
      readMemoryDocument(file("网页导出.doc", strToU8(html))),
    ).resolves.toEqual({
      kind: "text",
      text: "记住 <script> 是文字\n生日 & 喜好",
    });
  });
  it("兼容 RTF 的 Unicode、转义、代码页，跳过图片与域指令", async () => {
    const rtf = String.raw`{\rtf1\ansi\ansicpg1252\uc1{\fonttbl{\f0 ignored;}}\u35760?\u24518?\par caf\'e9\tab \{ok\}{\pict 000000}{\field{\*\fldinst HYPERLINK evil}{\fldrslt visible}}}`;
    await expect(
      readMemoryDocument(file("富文本.doc", strToU8(rtf))),
    ).resolves.toEqual({ kind: "text", text: "记忆\ncafé\t{ok}visible" });
    await expect(
      readMemoryDocument(
        file("记忆.rtf", strToU8(String.raw`{\rtf1\u35760?\u24518?}`)),
      ),
    ).resolves.toEqual({ kind: "text", text: "记忆" });
  });
  it("限制容器大小、空正文、过期取消与损坏 PDF，不返回部分内容", async () => {
    await expect(
      readMemoryDocument({
        name: "大.docx",
        size: MAX_OFFICE_FILE_BYTES + 1,
      } as File),
    ).rejects.toThrow("10 MB");
    await expect(
      readMemoryDocument(file("空.docx", docxFixture("<w:p/>"))),
    ).rejects.toThrow("没有可提取");
    await expect(
      readMemoryDocument(file("坏.pdf", strToU8("not pdf"))),
    ).rejects.toThrow("PDF 文件内容");
    const controller = new AbortController();
    controller.abort();
    await expect(
      readMemoryDocument(
        file("记忆.doc", binaryDocFixture("记忆")),
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
