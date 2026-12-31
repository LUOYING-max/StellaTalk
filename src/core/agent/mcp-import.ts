export interface McpImportEntry {
  name: string;
  url: string;
  enabled: boolean;
  token?: string;
}

export interface McpImportResult {
  entries: McpImportEntry[];
  warnings: string[];
}

export const MAX_MCP_IMPORT_BYTES = 1024 * 1024;
export const MAX_MCP_IMPORT_ENTRIES = 20;
// McpService.MAX_SERVERS; import previews may contain more than the free slots.
export const MAX_MCP_SERVERS = 12;
const CONTROL = /\p{Cc}/u;
const PLACEHOLDER = /\$\{[^}]+\}|\{\{[^}]+\}\}|^env:/i;
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function own(value: object, key: string) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

/** The backend rechecks DNS and private-address policy before making requests. */
function publicHttps(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const text = value.trim();
  if (
    !text ||
    text.length > 2048 ||
    CONTROL.test(text) ||
    PLACEHOLDER.test(text) ||
    text.includes("?") ||
    text.includes("#")
  )
    return;
  try {
    const url = new URL(text);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port === "0"
    )
      return;
    const host = url.hostname.toLowerCase();
    if (
      !host ||
      !host.includes(".") ||
      host.endsWith(".") ||
      /(?:^|\.)(?:localhost|local|internal|home|lan)$/.test(host)
    )
      return;
    if (host.includes(":")) return; // IPv6 literals need the server's explicit policy.
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      const [a, b, c] = host.split(".").map(Number);
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        a! >= 224 ||
        (a === 100 && b! >= 64 && b! <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b! >= 16 && b! <= 31) ||
        (a === 192 && [0, 2, 168].includes(b!)) ||
        (a === 198 && [18, 19, 51].includes(b!)) ||
        (a === 203 && b === 0 && c === 113)
      )
        return;
    }
    return url.toString();
  } catch {
    return;
  }
}

function credential(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 16_384 &&
    !CONTROL.test(value) &&
    !PLACEHOLDER.test(value)
  );
}

/** Parse configuration data only. Imported commands and arbitrary headers never run. */
export function parseMcpImport(text: string): McpImportResult {
  if (new TextEncoder().encode(text).byteLength > MAX_MCP_IMPORT_BYTES)
    throw new Error("导入文件不能超过 1 MB。");
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/u, "").trim());
  } catch {
    throw new Error("JSON 格式无效，请检查括号、引号和逗号。");
  }
  let candidates: { name?: string; value: unknown }[];
  if (Array.isArray(data)) candidates = data.map((value) => ({ value }));
  else if (object(data) && own(data, "mcpServers")) {
    if (!object(data.mcpServers))
      throw new Error("mcpServers 需要是按服务名称组织的对象。");
    candidates = Object.entries(data.mcpServers).map(([name, value]) => ({
      name,
      value,
    }));
  } else if (
    object(data) &&
    (own(data, "url") || own(data, "command") || own(data, "type"))
  ) {
    candidates = [{ value: data }];
  } else throw new Error("请导入 mcpServers 配置、单个服务对象或服务数组。");
  if (!candidates.length) throw new Error("配置中没有服务。");
  if (candidates.length > MAX_MCP_IMPORT_ENTRIES)
    throw new Error(
      "一次最多预览 20 个服务，请分批导入；账号最多保存 12 个服务。",
    );
  const entries: McpImportEntry[] = [];
  const warnings: string[] = [];
  const urls = new Set<string>();
  for (const [index, { name: mappedName, value }] of candidates.entries()) {
    // Never echo imported names, URLs, header values or parse errors: any may
    // contain a pasted secret. Only a stable item number appears in warnings.
    const warn = (message: string) =>
      warnings.push(`第 ${index + 1} 项：${message}`);
    if (!object(value)) {
      warn("服务配置需要是对象，已跳过。");
      continue;
    }
    if (
      own(value, "command") ||
      own(value, "args") ||
      own(value, "env") ||
      value.type === "stdio"
    ) {
      warn(
        "本机命令（stdio）不能在手机运行；请提供远程 Streamable HTTP 地址，已跳过。",
      );
      continue;
    }
    if (value.type === "sse" || value.transport === "sse") {
      warn(
        "当前支持 Streamable HTTP；旧 SSE 配置请向服务商获取新版地址后导入，已跳过。",
      );
      continue;
    }
    if (
      ["oauth", "oauth2", "auth", "authProvider", "oauthClientMetadata"].some(
        (key) => own(value, key),
      )
    ) {
      warn(
        "当前不能执行 OAuth 登录或导入其他认证配置；请使用服务支持的 Bearer 凭据，已跳过。",
      );
      continue;
    }
    if (
      (value.type !== undefined &&
        (typeof value.type !== "string" ||
          !["http", "streamable-http"].includes(value.type))) ||
      (value.transport !== undefined &&
        (typeof value.transport !== "string" ||
          !["http", "streamable-http"].includes(value.transport)))
    ) {
      warn("服务协议不受支持，请使用 http 或 streamable-http，已跳过。");
      continue;
    }
    const name =
      typeof value.name === "string" ? value.name.trim() : mappedName?.trim();
    if (!name || name.length > 100 || CONTROL.test(name)) {
      warn("请提供 1–100 字符的服务名称，已跳过。");
      continue;
    }
    const url = publicHttps(value.url);
    if (!url) {
      warn("需要不含凭据、查询参数或片段的公网 HTTPS 地址，已跳过。");
      continue;
    }
    if (value.enabled !== undefined && typeof value.enabled !== "boolean") {
      warn("enabled 必须为 true 或 false，已跳过。");
      continue;
    }
    if (value.disabled !== undefined && typeof value.disabled !== "boolean") {
      warn("disabled 必须为 true 或 false，已跳过。");
      continue;
    }
    if (
      typeof value.enabled === "boolean" &&
      typeof value.disabled === "boolean" &&
      value.enabled === value.disabled
    ) {
      warn("启用和停用配置互相冲突，已跳过。");
      continue;
    }
    let token: string | undefined;
    if (own(value, "token")) {
      if (!credential(value.token)) {
        warn("访问凭据无效、过长或含未填写的变量，已跳过。");
        continue;
      }
      token = value.token.trim();
    }
    if (own(value, "headers")) {
      if (!object(value.headers)) {
        warn("请求头需要是对象，已跳过。");
        continue;
      }
      const headers = Object.entries(value.headers);
      if (
        headers.length > 1 ||
        headers.some(([key]) => key.toLowerCase() !== "authorization")
      ) {
        warn(
          "仅支持 Authorization Bearer 凭据；其他自定义请求头无法转接，已跳过。",
        );
        continue;
      }
      if (headers.length) {
        const authorization = headers[0]![1];
        const bearer =
          typeof authorization === "string" && !CONTROL.test(authorization)
            ? /^Bearer +(.+)$/i.exec(authorization.trim())?.[1]?.trim()
            : undefined;
        if (!bearer || !credential(bearer)) {
          warn("仅支持已填写的 Authorization Bearer 凭据，已跳过。");
          continue;
        }
        if (token !== undefined && token !== bearer) {
          warn("两处访问凭据不一致，已跳过。");
          continue;
        }
        token = bearer;
      }
    }
    if (urls.has(url)) {
      warn("与前面的服务地址重复，已跳过。");
      continue;
    }
    urls.add(url);
    entries.push({
      name,
      url,
      enabled:
        typeof value.enabled === "boolean"
          ? value.enabled
          : value.disabled !== true,
      ...(token !== undefined ? { token } : {}),
    });
  }
  return { entries, warnings };
}
