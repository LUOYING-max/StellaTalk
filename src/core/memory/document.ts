import type { Persona } from "../../data/models";

export const MAX_MEMORY_LENGTH = 100_000;
export const MAX_MEMORY_FILE_BYTES = 1024 * 1024;
export const MAX_OFFICE_FILE_BYTES = 10 * 1024 * 1024;
const FORMAT = "stellatalk.persona";

export interface PersonaDocument {
  format: typeof FORMAT;
  version: 1;
  name: string;
  description: string;
  systemPrompt: string;
  memory: string;
}
export type MemoryImport =
  | { kind: "text"; text: string }
  | { kind: "persona"; document: PersonaDocument };

function boundedText(value: unknown, max: number, label: string): string {
  if (typeof value !== "string" || value.length > max || value.includes("\0"))
    throw new Error(`${label}格式无效或过长。`);
  return value;
}

function validateDocument(input: unknown): PersonaDocument {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("角色文档格式无效。");
  const data = input as Record<string, unknown>;
  const keys = [
    "format",
    "version",
    "name",
    "description",
    "systemPrompt",
    "memory",
  ];
  if (
    data.format !== FORMAT ||
    data.version !== 1 ||
    Object.keys(data).some((key) => !keys.includes(key))
  )
    throw new Error(
      "请选择从 AI 编辑页导出的角色 JSON 文档；普通记忆请使用 TXT 或 Markdown。",
    );
  const name = boundedText(data.name, 100, "名字");
  const systemPrompt = boundedText(
    data.systemPrompt,
    MAX_MEMORY_LENGTH,
    "性格",
  );
  if (!name.trim()) throw new Error("角色文档缺少名字。");
  return {
    format: FORMAT,
    version: 1,
    name,
    description: boundedText(data.description, 2000, "介绍"),
    systemPrompt,
    memory: boundedText(data.memory, MAX_MEMORY_LENGTH, "记忆"),
  };
}

function documentExtension(filename: string, containers = false): string {
  const extension = filename.split(".").pop()?.toLowerCase() || "";
  const formats = ["md", "markdown", "txt", "json"];
  if (containers) formats.push("pdf", "doc", "docx", "rtf");
  if (!formats.includes(extension))
    throw new Error(
      containers
        ? "请选择 PDF、Word（.docx、.doc）、RTF、Markdown、TXT 或本应用导出的角色 JSON 文档。"
        : "请选择 Markdown、TXT 或本应用导出的角色 JSON；PDF、Word 请通过文件导入。",
    );
  return extension;
}

export function parseMemoryDocument(
  text: string,
  filename: string,
): MemoryImport {
  const extension = documentExtension(filename);
  if (new TextEncoder().encode(text).byteLength > MAX_MEMORY_FILE_BYTES)
    throw new Error("文档不能超过 1 MB。");
  const content = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (extension !== "json") {
    boundedText(content, MAX_MEMORY_LENGTH, "文档");
    if (!content.trim()) throw new Error("文档内容为空。");
    return { kind: "text", text: content.trim() };
  }
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    throw new Error("JSON 文档无法解析。");
  }
  return { kind: "persona", document: validateDocument(data) };
}

export async function readMemoryDocument(
  file: File,
  signal?: AbortSignal,
): Promise<MemoryImport> {
  const container = /\.(?:pdf|docx?|rtf)$/i.test(file.name || "");
  if (file.size > (container ? MAX_OFFICE_FILE_BYTES : MAX_MEMORY_FILE_BYTES))
    throw new Error(
      container ? "PDF、Word、RTF 文档不能超过 10 MB。" : "文档不能超过 1 MB。",
    );
  const extension = documentExtension(file.name, true);
  signal?.throwIfAborted();
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw new Error("无法读取文档，请重新选择文件。");
  }
  signal?.throwIfAborted();
  if (container) {
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(
      () =>
        controller.abort(new Error("文档解析超时，请拆分或简化文档后重试。")),
      45_000,
    );
    try {
      let text: string;
      const bytes = new Uint8Array(buffer);
      if (extension === "pdf") {
        if (
          !new TextDecoder().decode(bytes.subarray(0, 1024)).includes("%PDF-")
        )
          throw new Error("PDF 文件内容与格式不符或已损坏。");
        const { extractPdfText } = await import("./pdf-document");
        controller.signal.throwIfAborted();
        text = await extractPdfText(bytes, controller.signal);
      } else {
        const { extractDocxText, extractDocText, extractRtfDocText } =
          await import("./word-document");
        controller.signal.throwIfAborted();
        text =
          extension === "docx"
            ? extractDocxText(bytes)
            : extension === "rtf"
              ? extractRtfDocText(bytes)
              : extractDocText(bytes);
      }
      controller.signal.throwIfAborted();
      if (!text.trim())
        throw new Error(
          "文档中没有可提取的文字，图片和扫描件请先进行 OCR 文字识别。",
        );
      return parseMemoryDocument(text, "extracted.txt");
    } catch (cause) {
      controller.signal.throwIfAborted();
      throw cause;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    }
  }
  let text: string;
  try {
    // 使用严格 UTF-8 解码，避免乱码覆盖可编辑的性格与记忆。
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw new Error("无法读取文档，请另存为 UTF-8 编码后重试。");
  }
  return parseMemoryDocument(text, file.name);
}

export function appendMemoryText(current: string, incoming: string): string {
  const text = current.trim()
    ? `${current.trimEnd()}\n\n${incoming}`
    : incoming;
  return boundedText(text, MAX_MEMORY_LENGTH, "合并后的内容");
}

export function exportPersonaDocument(persona: Persona): string {
  // 迁移仅携带性格与记忆，不包含连接、密钥、头像和会话。
  return JSON.stringify(
    validateDocument({
      format: FORMAT,
      version: 1,
      name: persona.name.trim(),
      description: persona.description,
      systemPrompt: persona.systemPrompt,
      memory: persona.memory || "",
    }),
    null,
    2,
  );
}
