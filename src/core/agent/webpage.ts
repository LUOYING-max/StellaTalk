import { authenticatedAccountRequest, AuthApiError } from "../auth/session";

export interface WebpageContent {
  url: string;
  title: string;
  content: string;
  truncated: boolean;
}

function webpageUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error("请提供完整的 HTTP 或 HTTPS 网页链接。");
  }
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    input.length > 4096
  )
    throw new Error("请提供不含账号密码的 HTTP 或 HTTPS 网页链接。");
  return url.href;
}

export async function readWebpage(
  input: string,
  signal: AbortSignal,
): Promise<WebpageContent> {
  const response = await authenticatedAccountRequest<WebpageContent>(
    "/me/agent/webpage",
    {
      method: "POST",
      body: JSON.stringify({ url: webpageUrl(input) }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
    },
  ).catch((cause: unknown) => {
    if (signal.aborted || !(cause instanceof AuthApiError)) throw cause;
    if (cause.code === "SERVICE_UNAVAILABLE")
      throw new AuthApiError(
        "无法连接网页读取服务，尚未获取网页正文。请稍后重试，或直接粘贴正文。",
        "WEBPAGE_SERVICE_UNAVAILABLE",
      );
    if (["HTTP_404", "NOT_FOUND", "RESOURCE_NOT_FOUND"].includes(cause.code))
      throw new AuthApiError(
        "当前服务尚未提供网页读取功能，请更新服务后重试，或直接粘贴正文。",
        "WEBPAGE_SERVICE_NOT_READY",
      );
    throw cause;
  });
  const data = response.data;
  if (
    !data ||
    typeof data.url !== "string" ||
    typeof data.title !== "string" ||
    typeof data.content !== "string" ||
    typeof data.truncated !== "boolean" ||
    data.title.length > 4000 ||
    data.content.length > 100_000
  )
    throw new AuthApiError(
      "网页读取结果格式无效，请稍后重试。",
      "INVALID_RESPONSE",
    );
  webpageUrl(data.url);
  return data;
}
