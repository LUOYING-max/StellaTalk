import {
  getDocument,
  GlobalWorkerOptions,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

const cmaps = import.meta.glob<string>(
  "/node_modules/pdfjs-dist/cmaps/*.bcmap",
  { eager: true, query: "?url", import: "default" },
);
const fonts = import.meta.glob<string>(
  "/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}",
  { eager: true, query: "?url", import: "default" },
);
GlobalWorkerOptions.workerSrc = workerUrl;

export async function extractPdfText(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted();
  // Vite emits the worker, CMaps and standard fonts as local app assets. The
  // document only supplies bytes; no PDF URL, script, attachment or link runs.
  class LocalBinaryDataFactory {
    async fetch({ kind, filename }: { kind: string; filename: string }) {
      const assets = kind === "cMapUrl" ? cmaps : fonts;
      const folder = kind === "cMapUrl" ? "cmaps" : "standard_fonts";
      const url = assets[`/node_modules/pdfjs-dist/${folder}/${filename}`];
      if (!url) throw new Error("PDF 所需的本地字体数据不可用。");
      const response = await fetch(url, { signal, credentials: "omit" });
      if (!response.ok) throw new Error("PDF 本地字体数据读取失败。");
      return new Uint8Array(await response.arrayBuffer());
    }
  }
  const task = getDocument({
    data: bytes,
    cMapUrl: "local/",
    standardFontDataUrl: "local/",
    cMapPacked: true,
    BinaryDataFactory: LocalBinaryDataFactory,
    useWorkerFetch: false,
    useSystemFonts: false,
    disableFontFace: true,
    useWasm: false,
    enableXfa: false,
    stopAtErrors: true,
    maxImageSize: 0,
    verbosity: 0,
  });
  const cancel = () => {
    void task.destroy().catch(() => {});
  };
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();
  try {
    const document = await task.promise;
    if (document.numPages > 200)
      throw new Error("PDF 不能超过 200 页，请拆分后导入。");
    const parts: string[] = [];
    let length = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      signal?.throwIfAborted();
      const page = await document.getPage(pageNumber);
      const reader = page.streamTextContent().getReader();
      try {
        while (true) {
          signal?.throwIfAborted();
          const { value, done } = await reader.read();
          if (done) break;
          for (const item of value.items) {
            if (!("str" in item)) continue;
            const text = `${item.str}${item.hasEOL ? "\n" : " "}`;
            length += text.length;
            if (length > 100_000)
              throw new Error("文档文字不能超过 100000 字符。");
            parts.push(text);
          }
        }
        parts.push("\n");
        length++;
      } finally {
        await reader.cancel().catch(() => {});
        page.cleanup();
      }
    }
    const text = parts
      .join("")
      .replace(/[ \t]+\n/g, "\n")
      .trim();
    if (!text)
      throw new Error(
        "PDF 中没有可提取的文字。扫描件或图片 PDF 请先进行 OCR 文字识别。",
      );
    return text;
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause instanceof Error && cause.name === "PasswordException")
      throw new Error("无法导入加密的 PDF，请移除密码后重试。");
    if (cause instanceof Error && /^(PDF |文档文字)/.test(cause.message))
      throw cause;
    throw new Error("PDF 文档损坏或无法读取，请重新导出为 PDF 后重试。");
  } finally {
    signal?.removeEventListener("abort", cancel);
    await task.destroy().catch(() => {});
  }
}
