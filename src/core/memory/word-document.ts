import { unzipSync } from "fflate";
import * as CFB from "cfb";

const MAX_XML_BYTES = 4 * 1024 * 1024;
const MAX_TEXT = 100_000;
const WINDOWS_1252: Record<number, number> = {
  0x80: 0x20ac,
  0x82: 0x201a,
  0x83: 0x0192,
  0x84: 0x201e,
  0x85: 0x2026,
  0x86: 0x2020,
  0x87: 0x2021,
  0x88: 0x02c6,
  0x89: 0x2030,
  0x8a: 0x0160,
  0x8b: 0x2039,
  0x8c: 0x0152,
  0x8e: 0x017d,
  0x91: 0x2018,
  0x92: 0x2019,
  0x93: 0x201c,
  0x94: 0x201d,
  0x95: 0x2022,
  0x96: 0x2013,
  0x97: 0x2014,
  0x98: 0x02dc,
  0x99: 0x2122,
  0x9a: 0x0161,
  0x9b: 0x203a,
  0x9c: 0x0153,
  0x9e: 0x017e,
  0x9f: 0x0178,
};
const WORD_NS = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);

function invalid(): never {
  throw new Error(
    "Word 文档损坏或格式不受支持，请用 Word 另存为 DOCX 后重试。",
  );
}

function limit(text: string): string {
  if (text.length > MAX_TEXT) throw new Error("文档文字不能超过 100000 字符。");
  return text;
}

function decode(bytes: Uint8Array, encoding = "utf-8"): string {
  try {
    if (encoding === "windows-1252")
      return Array.from(bytes, (value) =>
        String.fromCodePoint(WINDOWS_1252[value] ?? value),
      ).join("");
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Word 文档文字编码无法识别，请另存为 DOCX 后重试。");
  }
}

export function extractDocxText(bytes: Uint8Array): string {
  let files: ReturnType<typeof unzipSync>;
  let entries = 0;
  let total = 0;
  const names = new Set<string>();
  try {
    files = unzipSync(bytes, {
      filter(entry) {
        // Only document.xml is inflated. Bound every central-directory entry,
        // including entries we do not open, before trusting the archive.
        entries++;
        total += entry.originalSize;
        if (
          entries > 512 ||
          total > 40 * 1024 * 1024 ||
          names.has(entry.name) ||
          entry.name.length > 512 ||
          entry.originalSize < 0 ||
          (entry.name === "word/document.xml" &&
            entry.originalSize > MAX_XML_BYTES)
        )
          throw new Error("Word 文档展开后过大或包含重复条目。");
        names.add(entry.name);
        return entry.name === "word/document.xml";
      },
    });
  } catch (cause) {
    if (cause instanceof Error && cause.message.startsWith("Word 文档展开"))
      throw cause;
    invalid();
  }
  const xmlBytes = files["word/document.xml"];
  if (!xmlBytes?.length || xmlBytes.length > MAX_XML_BYTES) invalid();
  let xml: string;
  if (xmlBytes[0] === 0xff && xmlBytes[1] === 0xfe)
    xml = decode(xmlBytes, "utf-16le");
  else if (xmlBytes[0] === 0xfe && xmlBytes[1] === 0xff)
    xml = decode(xmlBytes, "utf-16be");
  else xml = decode(xmlBytes);
  // No document type, entity expansion, macros, relationship, or external URL
  // is processed. The detached XML DOM is used only to read main-body text.
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) invalid();
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.getElementsByTagName("parsererror").length) invalid();
  const body = Array.from(document.getElementsByTagNameNS("*", "body")).find(
    (element) => WORD_NS.has(element.namespaceURI || ""),
  );
  if (!body) invalid();
  const parts: string[] = [];
  let length = 0;
  const append = (text: string) => {
    length += text.length;
    if (length > MAX_TEXT) limit("x".repeat(MAX_TEXT + 1));
    parts.push(text);
  };
  // Iterative traversal also bounds deeply nested, malicious XML documents.
  const stack: Array<{ node: Element; end?: boolean }> = [{ node: body }];
  let visited = 0;
  while (stack.length) {
    if (++visited > 200_000) throw new Error("Word 文档结构过于复杂。");
    const { node, end } = stack.pop()!;
    const word = WORD_NS.has(node.namespaceURI || "");
    const name = word ? node.localName : "";
    if (end) {
      if (name === "p" || name === "tr") append("\n");
      else if (name === "tc") append("\t");
      continue;
    }
    if (name === "del" || name === "moveFrom" || name === "instrText") continue;
    if (name === "t") append(node.textContent || "");
    else if (name === "tab") append("\t");
    else if (name === "br" || name === "cr") append("\n");
    else {
      stack.push({ node, end: true });
      for (let index = node.children.length - 1; index >= 0; index--)
        stack.push({ node: node.children[index]! });
    }
  }
  return parts.join("").replace(/\n\t/g, "\t").replace(/\t\n/g, "\n");
}

// MS-DOC 2.5.2/2.5.4/2.5.6, 2.8.35 and 2.9.73: FIB lengths,
// main-document CP range and CLX piece table, rather than scanning binary data.
// https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-doc/
export function extractBinaryDocText(bytes: Uint8Array): string {
  let container: CFB.CFB$Container;
  try {
    container = CFB.read(bytes, { type: "array" });
  } catch {
    invalid();
  }
  const entry = CFB.find(container, "WordDocument");
  if (!entry || !entry.content || entry.content.length < 154) invalid();
  const word = Uint8Array.from(entry.content);
  const view = new DataView(word.buffer);
  const u16 = (at: number) => {
    if (at < 0 || at + 2 > word.length) invalid();
    return view.getUint16(at, true);
  };
  const u32 = (at: number) => {
    if (at < 0 || at + 4 > word.length) invalid();
    return view.getUint32(at, true);
  };
  if (u16(0) !== 0xa5ec) invalid();
  if (u16(2) < 0xc1)
    throw new Error("暂不支持 Word 95 及更早的 DOC，请另存为 DOCX 后导入。");
  const flags = u16(10);
  if (flags & 0x0100)
    throw new Error("无法导入加密的 Word 文档，请移除密码后重试。");
  const csw = u16(32);
  const cslwAt = 34 + csw * 2;
  const cslw = u16(cslwAt);
  const lwAt = cslwAt + 2;
  if (csw < 14 || cslw < 22) invalid();
  const textLength = u32(lwAt + 12);
  if (textLength > MAX_TEXT) throw new Error("文档文字不能超过 100000 字符。");
  const pairCountAt = lwAt + cslw * 4;
  if (u16(pairCountAt) < 34) invalid();
  const clxPairAt = pairCountAt + 2 + 33 * 8;
  const clxOffset = u32(clxPairAt);
  const clxLength = u32(clxPairAt + 4);
  const tableEntry = CFB.find(container, flags & 0x0200 ? "1Table" : "0Table");
  if (!tableEntry?.content || !clxLength) invalid();
  const table = Uint8Array.from(tableEntry.content);
  if (clxOffset + clxLength > table.length) invalid();
  const tableView = new DataView(table.buffer);
  let at = clxOffset;
  const end = clxOffset + clxLength;
  // CLX may start with a sequence of Prc records; each is bounded by cbGrpprl.
  while (table[at] === 1) {
    if (at + 3 > end) invalid();
    at += 3 + tableView.getUint16(at + 1, true);
    if (at > end) invalid();
  }
  if (table[at] !== 2 || at + 5 > end) invalid();
  const length = tableView.getUint32(at + 1, true);
  at += 5;
  if (length < 4 || (length - 4) % 12 || at + length > end) invalid();
  const pieces = (length - 4) / 12;
  if (pieces > 100_000 || tableView.getUint32(at, true) !== 0) invalid();
  const pcdAt = at + (pieces + 1) * 4;
  const parts: string[] = [];
  let covered = 0;
  for (let piece = 0; piece < pieces && covered < textLength; piece++) {
    const cp = tableView.getUint32(at + piece * 4, true);
    const next = tableView.getUint32(at + (piece + 1) * 4, true);
    if (cp !== covered || next <= cp) invalid();
    const count = Math.min(next, textLength) - cp;
    const compressedOffset = tableView.getUint32(pcdAt + piece * 8 + 2, true);
    const compressed = Boolean(compressedOffset & 0x40000000);
    const fc = compressedOffset & 0x3fffffff;
    if (compressed && fc % 2) invalid();
    const offset = compressed ? fc / 2 : fc;
    const byteLength = count * (compressed ? 1 : 2);
    if (offset + byteLength > word.length) invalid();
    const data = word.subarray(offset, offset + byteLength);
    // MS-DOC compressed text is Unicode U+0000..00FF plus the documented
    // Windows-1252 substitutions; 0x80/0x8D/0x8E/0x8F/0x90/0x9D/0x9E
    // retain their original Unicode control values.
    let text = decode(data, compressed ? "windows-1252" : "utf-16le");
    if (compressed)
      text = Array.from(data, (value, index) =>
        [0x80, 0x8d, 0x8e, 0x8f, 0x90, 0x9d, 0x9e].includes(value)
          ? String.fromCharCode(value)
          : text[index]!,
      ).join("");
    parts.push(text);
    covered = Math.min(next, textLength);
  }
  if (covered !== textLength) invalid();
  // Keep field results, never their instructions (e.g. HYPERLINK / DDE).
  const fields: boolean[] = [];
  let hiddenFields = 0;
  let output = "";
  for (const character of parts.join("")) {
    if (character === "\x13") {
      if (fields.length >= 256) invalid();
      fields.push(false);
      hiddenFields++;
    } else if (character === "\x14" && fields.length) {
      if (!fields[fields.length - 1]) hiddenFields--;
      fields[fields.length - 1] = true;
    } else if (character === "\x15" && fields.length) {
      if (!fields.pop()) hiddenFields--;
    } else if (!hiddenFields) output += character;
  }
  return (
    output
      .replace(/\r|\v|\f/g, "\n")
      // Word uses these binary control codes for cells, fields and inline objects.
      // eslint-disable-next-line no-control-regex
      .replace(/\x07/g, "\t")
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0e-\x1f\x7f-\x9f]/g, "")
  );
}

export function extractHtmlDocText(bytes: Uint8Array): string {
  const head = new TextDecoder("windows-1252").decode(bytes.subarray(0, 2048));
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1];
  let html: string;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) html = decode(bytes, "utf-16le");
  else if (bytes[0] === 0xfe && bytes[1] === 0xff)
    html = decode(bytes, "utf-16be");
  else html = decode(bytes, charset || "utf-8");
  // Strip tags before decoding entities. No HTML tree, URL, image, script or
  // embedded object is ever loaded into the page.
  const plain = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<(script|style|head|object|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      "",
    )
    .replace(/<(?:br|hr)\b[^>]*>|<\/(?:p|div|h[1-6]|li|tr|table)\s*>/gi, "\n")
    .replace(/<\/(?:td|th)\s*>/gi, "\t")
    .replace(/<[^>]*>/g, "");
  const textarea = document.createElement("textarea");
  textarea.innerHTML = plain.replace(/</g, "&lt;");
  return limit(textarea.value);
}

export function extractRtfDocText(bytes: Uint8Array): string {
  let raw = "";
  for (let offset = 0; offset < bytes.length; offset += 8192)
    raw += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  if (!/^\s*\{\\rtf\d/.test(raw)) invalid();
  type State = { skip: boolean; uc: number };
  const stack: State[] = [];
  let state: State = { skip: false, uc: 1 };
  let charset = "windows-1252";
  let fallback = 0;
  let output = "";
  let pending: number[] = [];
  const flush = () => {
    if (pending.length) output += decode(new Uint8Array(pending), charset);
    pending = [];
    limit(output);
  };
  const write = (value: number) => {
    if (fallback) fallback--;
    else if (!state.skip) {
      if (pending.length >= MAX_TEXT)
        throw new Error("文档文字不能超过 100000 字符。");
      pending.push(value);
    }
  };
  const destinations = new Set([
    "fonttbl",
    "colortbl",
    "stylesheet",
    "info",
    "pict",
    "object",
    "header",
    "headerl",
    "headerr",
    "footer",
    "footerl",
    "footerr",
    "footnote",
    "annotation",
    "listtable",
    "listoverridetable",
    "datastore",
    "themedata",
    "xmlnstbl",
    "rsidtbl",
    "fldinst",
    "generator",
  ]);
  for (let index = 0; index < raw.length; index++) {
    const character = raw[index]!;
    if (character === "{") {
      flush();
      if (stack.length >= 256) invalid();
      stack.push({ ...state });
    } else if (character === "}") {
      flush();
      if (!stack.length) invalid();
      state = stack.pop()!;
    } else if (character === "\\") {
      const next = raw[++index];
      if (
        next === "'" &&
        /^[\da-f]{2}$/i.test(raw.slice(index + 1, index + 3))
      ) {
        write(parseInt(raw.slice(index + 1, index + 3), 16));
        index += 2;
      } else if (next === "\\" || next === "{" || next === "}")
        write(next.charCodeAt(0));
      else if (next === "*") state.skip = true;
      else if (next === "~") write(0xa0);
      else if (next === "_") write(0x2d);
      else {
        const control = /^([a-z]+)(-?\d+)? ?/i.exec(raw.slice(index));
        if (!control) continue;
        index += control[0].length - 1;
        const name = control[1]!;
        const value = Number(control[2]);
        if (destinations.has(name)) state.skip = true;
        else if (name === "ansicpg") {
          flush();
          charset =
            value === 65001
              ? "utf-8"
              : value === 936
                ? "gbk"
                : `windows-${value}`;
        } else if (
          name === "uc" &&
          Number.isInteger(value) &&
          value >= 0 &&
          value <= 16
        )
          state.uc = value;
        else if (name === "u" && Number.isInteger(value)) {
          flush();
          if (!state.skip) output += String.fromCharCode(value & 0xffff);
          if (!state.skip) fallback = state.uc;
        } else if (name === "bin" && Number.isInteger(value) && value >= 0) {
          if (index + value >= raw.length) invalid();
          index += value;
        } else if (
          !state.skip &&
          ["par", "line", "row", "cell", "tab"].includes(name)
        ) {
          flush();
          output += name === "cell" || name === "tab" ? "\t" : "\n";
        }
      }
    } else if (character !== "\r" && character !== "\n")
      write(character.charCodeAt(0));
  }
  flush();
  if (stack.length) invalid();
  return limit(output);
}

export function extractDocText(bytes: Uint8Array): string {
  const head = new TextDecoder("utf-8")
    .decode(bytes.subarray(0, 1024))
    .trimStart();
  if (head.startsWith("{\\rtf")) return extractRtfDocText(bytes);
  if (/^(?:<!doctype\s+html|<html\b|<\?xml)/i.test(head))
    return extractHtmlDocText(bytes);
  if (bytes[0] === 0xff || bytes[0] === 0xfe) {
    const text = decode(bytes, bytes[0] === 0xff ? "utf-16le" : "utf-16be");
    if (/^\s*(?:<!doctype\s+html|<html\b)/i.test(text))
      return extractHtmlDocText(bytes);
  }
  if (
    [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every(
      (value, index) => bytes[index] === value,
    )
  )
    return extractBinaryDocText(bytes);
  invalid();
}
