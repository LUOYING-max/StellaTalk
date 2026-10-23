import type { SafeError } from "../../data/models";

const messages: Record<string, string> = {
  CONFIGURATION: "请检查角色、模型与 AI 连接配置。",
  CREDENTIAL_LOCKED: "此连接尚未保存可用的 API Key，请到连接设置中输入。",
  INVALID_URL: "服务地址须使用 HTTPS；开发时可显式允许本机 HTTP。",
  AUTHENTICATION: "服务拒绝了凭据，请检查 Key 与模型访问权限。",
  RATE_LIMIT: "服务请求过于频繁，请稍后手动重试。",
  QUOTA_EXCEEDED: "服务余额、用量或支出额度已用尽，请检查账户计费与额度设置。",
  CONTEXT_LENGTH: "服务无法处理当前上下文，请缩短消息或降低输出上限。",
  PROVIDER: "AI 服务返回了错误，请检查连接配置后手动重试。",
  NETWORK: "无法连接 AI 服务，请检查网络、服务地址和浏览器直连支持。",
  FIRST_BYTE_TIMEOUT: "等待 AI 服务首个响应超时，请检查连接后重试。",
  IDLE_TIMEOUT: "AI 响应流长时间没有数据，已中止请求并保留收到的内容。",
  TIMEOUT: "请求超过整体时间上限，已中止并保留收到的内容。",
  CANCELLED: "生成已停止，已保留收到的内容。",
  BUSY: "该会话正在另一个页面或当前页面生成回复。",
  DATA_BUSY: "仍有对话或定时任务正在运行，请等待完成后再恢复或删除数据。",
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
  constructor(
    public readonly code: string,
    public readonly retryable = false,
    public readonly retryAfterSeconds?: number,
  ) {
    const base = messages[code] ?? messages.PROVIDER;
    super(
      code === "RATE_LIMIT" && retryAfterSeconds !== undefined
        ? base + " 服务建议至少等待 " + retryAfterSeconds + " 秒。"
        : base,
    );
    this.name = "AppError";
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
]);
export function httpError(
  status: number,
  codes: unknown[] = [],
  retryAfter?: string | null,
  now = Date.now(),
): AppError {
  if (status === 401 || status === 403) return new AppError("AUTHENTICATION");
  if (
    status === 402 ||
    codes.some(
      (code) => typeof code === "string" && quotaCodes.has(code.toLowerCase()),
    )
  )
    return new AppError("QUOTA_EXCEEDED");
  if (status === 429) {
    let seconds: number | undefined;
    if (retryAfter && retryAfter.length < 100) {
      const numeric = /^\d+(?:\.\d+)?$/.test(retryAfter.trim())
        ? Number(retryAfter)
        : (Date.parse(retryAfter) - now) / 1000;
      if (Number.isFinite(numeric) && numeric >= 0)
        seconds = Math.min(604800, Math.ceil(numeric));
    }
    return new AppError("RATE_LIMIT", true, seconds);
  }
  if (status === 408 || status === 504) return new AppError("TIMEOUT", true);
  if (status === 413 || codes.includes("context_length_exceeded"))
    return new AppError("CONTEXT_LENGTH");
  return new AppError("PROVIDER", status >= 500);
}

// 不把远端响应体、异常文案、地址或请求头复制到诊断中。
export function safeError(error: unknown): SafeError {
  if (error instanceof AppError) return error;
  if (error instanceof DOMException && error.name === "AbortError")
    return new AppError("CANCELLED");
  if (error instanceof TypeError) return new AppError("NETWORK", true);
  return new AppError("PROVIDER");
}
