import type { SafeError } from "../../data/models";

const messages: Record<string, string> = {
  AGENT_LIMIT: "本轮处理已达到次数或输出上限，请根据已有结果继续提问。",
  AGENT_TOOLS: "工具服务暂时无法连接，请检查工具服务设置或稍后重试。",
  CONFIGURATION: "请检查角色、模型与 AI 连接配置。",
  CREDENTIAL_LOCKED: "此连接尚未保存可用的 API Key，请到连接设置中输入。",
  INVALID_URL: "服务地址须使用 HTTPS；开发时可显式允许本机 HTTP。",
  AUTHENTICATION: "服务拒绝了凭据，请检查 Key 与模型访问权限。",
  RATE_LIMIT: "服务请求过于频繁，请稍后手动重试。",
  QUOTA_EXCEEDED: "服务余额、用量或支出额度已用尽，请检查账户计费与额度设置。",
  CONTEXT_LENGTH: "服务无法处理当前上下文，请缩短消息或降低输出上限。",
  MODEL_UNAVAILABLE:
    "模型或推理接入点不存在、尚未开通或未启用，请检查完整模型 ID、接入点状态和模型开通情况。",
  PERMISSION_DENIED:
    "当前账号或 API Key 没有使用此服务或模型的权限，请检查服务开通情况和授权范围。",
  INVALID_PARAMETER: "服务不支持当前请求参数，请检查模型、服务协议和参数设置。",
  IMAGE_UNSUPPORTED:
    "发送图片或表情需要图片理解，请在连接设置中选择支持识图的模型并启用图片理解。",
  MEDIA_UNAVAILABLE: "图片附件不可用，请重新添加后发送。",
  MEDIA_FORMAT: "图片格式暂不支持，请使用 JPEG、PNG 或 WebP。",
  MEDIA_TOO_LARGE: "图片请求过大，请减少附件数量或新建对话后重试。",
  EMPTY_RESPONSE:
    "模型已结束响应，但没有返回正文。推理模型可能已用完输出预算，请提高输出上限或检查模型设置后重试。",
  PROVIDER: "AI 服务返回了错误，请检查连接配置后手动重试。",
  NETWORK: "无法连接 AI 服务，请检查网络、服务地址和浏览器直连支持。",
  FIRST_BYTE_TIMEOUT: "等待 AI 服务首个响应超时，请检查连接后重试。",
  IDLE_TIMEOUT: "AI 响应流长时间没有数据，已中止请求并保留收到的内容。",
  TIMEOUT: "请求超过整体时间上限，已中止并保留收到的内容。",
  CANCELLED: "生成已停止，已保留收到的内容。",
  BUSY: "该会话正在另一个页面或当前页面生成回复。",
  DATA_BUSY:
    "仍有对话、定时任务或记忆整理正在运行，请等待完成后再恢复或删除数据。",
  DATA_REPLACING: "本地数据正在恢复或清理，请稍后再试。",
  JOB_BUSY: "此任务正在另一个页面执行，请等待完成。",
  INVALID_RESPONSE: "服务响应格式无法解析，请确认服务协议与模型配置。",
  INTERRUPTED: "页面中断了上一次生成，请手动重试。",
  STORAGE: "本地数据保存失败，请检查浏览器存储空间并导出已有数据。",
  OFFLINE: "当前处于离线状态，请恢复网络后重试。",
};

export class AppError extends Error implements SafeError {
  readonly safeMessage: string;
  readonly diagnosticId: string;
  readonly httpStatus?: number;
  constructor(
    public readonly code: string,
    public readonly retryable = false,
    public readonly retryAfterSeconds?: number,
    httpStatus?: number,
  ) {
    const base = messages[code] ?? messages.PROVIDER;
    const message =
      code === "RATE_LIMIT" && retryAfterSeconds !== undefined
        ? base + " 服务建议至少等待 " + retryAfterSeconds + " 秒。"
        : base;
    const status =
      typeof httpStatus === "number" &&
      Number.isInteger(httpStatus) &&
      httpStatus >= 400 &&
      httpStatus <= 599
        ? httpStatus
        : undefined;
    super(message + (status ? `（HTTP ${status}）` : ""));
    this.name = "AppError";
    this.httpStatus = status;
    this.safeMessage = this.message;
    this.diagnosticId = crypto.randomUUID();
  }
}

const quotaCodes = new Set([
  "insufficient_quota",
  "insufficient_balance",
  "balance_insufficient",
  "credit_balance_too_low",
  "exceeded_current_quota_error",
  "organization_usage_limit_exceeded",
  "organization_spend_limit_exceeded",
  "billing_hard_limit_reached",
  "arrearage",
  "accessdenied.unpayed",
  "quotaexceeded",
  "operationdenied.overduesuspended",
  "operationdenied.unpaidsuspended",
  "operationdenied.arrearage",
]);
// 只将已确认的机器错误码映射为本地安全文案，不保留远端错误正文。
const modelCodes = new Set([
  "model_not_found",
  "invalidendpointormodel.notfound",
  "invalidendpointormodel.modelidaccessdisabled",
  "invalidendpoint.closedendpoint",
  "modelnotopen",
]);
const permissionCodes = new Set([
  "permission_denied",
  "permission_error",
  "operationdenied.servicenotopen",
  "operationdenied.permissiondenied",
]);
const parameterCodes = new Set([
  "invalid_argument",
  "invalid_request_error",
  "invalidparameter",
  "invalidparameter.unsupportedparameter",
  "missingparameter",
]);
export function httpError(
  status: number,
  codes: unknown[] = [],
  retryAfter?: string | null,
  now = Date.now(),
): AppError {
  const normalizedCodes = codes
    .filter((code): code is string => typeof code === "string")
    .map((code) => code.toLowerCase());
  const result = (code: string, retryable = false, seconds?: number) =>
    new AppError(code, retryable, seconds, status);
  if (
    status === 401 ||
    normalizedCodes.some((code) =>
      ["invalid_api_key", "authentication_error", "unauthenticated"].includes(
        code,
      ),
    )
  )
    return result("AUTHENTICATION");
  if (status === 402 || normalizedCodes.some((code) => quotaCodes.has(code)))
    return result("QUOTA_EXCEEDED");
  if (normalizedCodes.some((code) => modelCodes.has(code)))
    return result("MODEL_UNAVAILABLE");
  if (normalizedCodes.some((code) => permissionCodes.has(code)))
    return result("PERMISSION_DENIED");
  if (status === 403) return result("AUTHENTICATION");
  if (
    status === 429 ||
    normalizedCodes.some((code) =>
      ["rate_limit_exceeded", "rate_limit_error"].includes(code),
    )
  ) {
    let seconds: number | undefined;
    if (retryAfter && retryAfter.length < 100) {
      const numeric = /^\d+(?:\.\d+)?$/.test(retryAfter.trim())
        ? Number(retryAfter)
        : (Date.parse(retryAfter) - now) / 1000;
      if (Number.isFinite(numeric) && numeric >= 0)
        seconds = Math.min(604800, Math.ceil(numeric));
    }
    return result("RATE_LIMIT", true, seconds);
  }
  if (status === 408 || status === 504) return result("TIMEOUT", true);
  if (status === 413 || normalizedCodes.includes("context_length_exceeded"))
    return result("CONTEXT_LENGTH");
  if (normalizedCodes.some((code) => parameterCodes.has(code)))
    return result("INVALID_PARAMETER");
  return result("PROVIDER", status >= 500);
}

// 不把远端响应体、异常文案、地址或请求头复制到诊断中。
export function safeError(error: unknown): SafeError {
  if (error instanceof AppError) return error;
  if (error instanceof DOMException && error.name === "AbortError")
    return new AppError("CANCELLED");
  if (error instanceof TypeError) return new AppError("NETWORK", true);
  return new AppError("PROVIDER");
}
