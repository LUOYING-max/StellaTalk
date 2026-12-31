/** Website and native clients share the catalog published by the API server. */
export function resolveBuiltinMediaRoot(
  configuredRoot?: string,
  apiBaseUrl?: string,
): string {
  const explicit = configuredRoot !== undefined;
  const value = (explicit ? configuredRoot : apiBaseUrl)?.trim();
  if (!value) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("素材服务地址配置无效，请使用完整的 HTTP 或 HTTPS 地址。");
  }
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("素材服务地址配置无效，请使用不含凭据或查询参数的 HTTP 或 HTTPS 地址。");
  return explicit ? url.href.replace(/\/+$/, "") : url.origin;
}
