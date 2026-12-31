import { authenticatedAccountRequest, AuthApiError } from "../auth/session";

export interface McpServer {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  hasToken: boolean;
  createdAt?: string | number;
  updatedAt?: string | number;
}
export interface McpToolDescriptor {
  serverId: string;
  serverName: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    openWorldHint?: boolean;
  };
}
export interface McpCallResult {
  content: unknown[];
  isError: boolean;
}
const root = "/me/agent/mcp";
let configurationVersion = 0;
export const mcpConfigurationVersion = () => configurationVersion;
function identifier(id: string) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id))
    throw new AuthApiError("工具服务标识无效。", "VALIDATION");
  return encodeURIComponent(id);
}
async function request<T>(path: string, options: RequestInit): Promise<T> {
  const response = await authenticatedAccountRequest<T>(root + path, {
    ...options,
    signal: options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(45_000)])
      : AbortSignal.timeout(45_000),
  });
  if (response.data === undefined)
    throw new AuthApiError("工具服务返回格式无效。", "INVALID_RESPONSE");
  return response.data;
}
export function listMcpServers(signal?: AbortSignal): Promise<McpServer[]> {
  return request("/servers", { method: "GET", signal });
}
export async function saveMcpServer(
  input: {
    id: string;
    name: string;
    url: string;
    enabled: boolean;
    token?: string;
  },
  signal?: AbortSignal,
): Promise<McpServer> {
  const { id, ...body } = input;
  const saved = await request<McpServer>(`/servers/${identifier(id)}`, {
    method: "PUT",
    body: JSON.stringify(body),
    signal,
  });
  configurationVersion++;
  return saved;
}
export async function deleteMcpServer(
  id: string,
  signal?: AbortSignal,
): Promise<void> {
  await authenticatedAccountRequest<void>(`${root}/servers/${identifier(id)}`, {
    method: "DELETE",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(45_000)])
      : AbortSignal.timeout(45_000),
  });
  configurationVersion++;
}
export function testMcpServer(
  id: string,
  signal?: AbortSignal,
): Promise<McpToolDescriptor[]> {
  return request(`/servers/${identifier(id)}/test`, { method: "POST", signal });
}
export function listMcpTools(
  signal?: AbortSignal,
): Promise<McpToolDescriptor[]> {
  return request("/tools", { method: "GET", signal });
}
export function callMcpTool(
  serverId: string,
  toolName: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
): Promise<McpCallResult> {
  identifier(serverId);
  return request("/call", {
    method: "POST",
    body: JSON.stringify({ serverId, toolName, arguments: args }),
    signal,
  });
}

/** The authenticated backend validates DNS, redirects, MIME and byte limits. */
export function fetchMcpImage(
  url: string,
  signal: AbortSignal,
): Promise<{ mimeType: string; data: string }> {
  return request("/media", {
    method: "POST",
    body: JSON.stringify({ url }),
    signal,
  });
}
