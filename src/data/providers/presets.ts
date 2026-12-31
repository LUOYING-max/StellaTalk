import type { AiConnection, ProviderType } from "../models";

export interface ProviderPreset {
  id: string;
  name: string;
  type: ProviderType;
  url: string;
  model: string;
  glyph: string;
  note: string;
  consoleUrl: string;
  hints: string;
}

// 预设模型是公开配置参考，不代表账户已开通；始终允许自定义模型或接入点 ID。
export const providerPresets: ProviderPreset[] = [
  {
    id: "doubao",
    name: "豆包",
    type: "openai",
    url: "https://ark.cn-beijing.volces.com/api/v3",
    // 2026-10-23 核对官方兼容示例：https://www.volcengine.com/docs/82379/1330626
    model: "doubao-seed-2-1-pro-260915",
    glyph: "豆",
    note: "火山方舟 · 豆包模型",
    consoleUrl:
      "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
    hints:
      "默认填入官方示例中的完整模型 ID，需先在火山方舟控制台开通；获取模型列表不代表此 Key 已获模型使用权限。也可填写控制台提供的其他完整模型 ID 或 ep-… 推理接入点；API Key 必须来自对应地域的火山方舟控制台。",
  },
  {
    id: "glm",
    name: "GLM · 智谱",
    type: "openai",
    url: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4.7",
    glyph: "G",
    note: "智谱开放平台",
    consoleUrl: "https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys",
    hints:
      "填写已开通的 GLM 模型 ID。Coding Plan 使用独立地址，可在 Base URL 中修改。",
  },
  {
    id: "kimi",
    name: "Kimi",
    type: "openai",
    url: "https://api.moonshot.cn/v1",
    // 2026-10-24 官方模型页：K2.5 于 2026-08-31 下线，K2.6 在役。
    model: "kimi-k2.6",
    glyph: "K",
    note: "Moonshot · 月之暗面",
    consoleUrl: "https://platform.kimi.com/console/api-keys",
    hints:
      "按控制台选择已开通的模型。Kimi K2.5 已于 2026 年 8 月 31 日退役；新连接参考 kimi-k2.6，适配器省略不兼容的温度参数。",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    type: "openai",
    url: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    glyph: "≈",
    note: "DS · 深度求索",
    consoleUrl: "https://platform.deepseek.com/api_keys",
    hints:
      "支持 DeepSeek 官方及 OpenAI 兼容地址，模型 ID 可按服务端开放情况调整。",
  },
  {
    id: "minimax",
    name: "MiniMax",
    type: "openai",
    url: "https://api.minimax.cn/v1",
    model: "MiniMax-M2.5",
    glyph: "M",
    note: "MiniMax 开放平台",
    consoleUrl: "https://platform.minimax.cn/console/keys",
    hints:
      "按账户填写模型 ID；M3 系列使用 max_completion_tokens，固定温度模型不发送温度。支持自定义原有 minimaxi.com / minimax.io 地址。",
  },
  {
    id: "qwen",
    name: "Qwen · 通义千问",
    type: "openai",
    url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    glyph: "✦",
    note: "阿里云百炼 · DashScope",
    consoleUrl:
      "https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key",
    hints:
      "API Key 必须与所选地域对应；新加坡、美国和工作空间专属地址可手动修改。",
  },
  {
    id: "openai",
    name: "OpenAI",
    type: "openai",
    url: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    glyph: "◎",
    note: "OpenAI 与兼容协议",
    consoleUrl: "https://platform.openai.com/api-keys",
    hints: "可使用 OpenAI 兼容的第三方服务地址和模型。",
  },
  {
    id: "anthropic",
    name: "Anthropic",
    type: "anthropic",
    url: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-5",
    glyph: "A",
    note: "Claude 原生协议",
    consoleUrl: "https://console.anthropic.com/settings/keys",
    hints: "使用原生 Messages 协议，服务需允许浏览器直连。",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    type: "gemini",
    url: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash",
    glyph: "✧",
    note: "Gemini 原生协议",
    consoleUrl: "https://aistudio.google.com/api-keys",
    hints: "使用 x-goog-api-key 请求头传递凭据，Key 不放入 URL。",
  },
  {
    id: "grok",
    name: "Grok · xAI",
    type: "openai",
    url: "https://api.x.ai/v1",
    // 2026-11-11 核对 xAI 官方模型与兼容接口说明。
    model: "grok-4.7",
    glyph: "𝕏",
    note: "xAI 开放平台",
    consoleUrl: "https://console.x.ai/",
    hints:
      "使用 xAI 控制台的 API Key，通过 OpenAI 兼容协议连接；可获取模型列表，选择当前账户可用的模型，也可手动填写模型 ID。",
  },
];

/** 仅提示已确认的官方模型退役；不迁移或覆盖用户保存的配置。 */
export function connectionModelWarning(
  connection: Pick<AiConnection, "providerType" | "baseUrl" | "defaultModel">,
): string | undefined {
  if (connection.providerType !== "openai") return undefined;
  try {
    const host = new URL(connection.baseUrl).hostname;
    if (
      ["api.moonshot.cn", "api.moonshot.ai"].includes(host) &&
      connection.defaultModel.trim().toLowerCase() === "kimi-k2.5"
    )
      return "Kimi K2.5 已于 2026 年 8 月 31 日退役。请获取模型列表并选择当前账户可用模型（例如 kimi-k2.6），然后重新测试。已保存配置不会自动修改；若 AI 伙伴单独指定了旧模型，也需在伙伴设置中更新。";
  } catch {
    // 无效地址由连接校验提示，避免把其他服务的同名模型误认作官方退役模型。
  }
  return undefined;
}

export function presetForUrl(baseUrl: string): ProviderPreset | undefined {
  try {
    const host = new URL(baseUrl).hostname;
    if (["api.moonshot.cn", "api.moonshot.ai"].includes(host))
      return providerPresets.find((p) => p.id === "kimi");
    if (/^(api\.)?minimaxi?\.(com|cn|io)$/.test(host))
      return providerPresets.find((p) => p.id === "minimax");
    if (host.includes("dashscope") || host.includes("aliyuncs.com"))
      return providerPresets.find((p) => p.id === "qwen");
    return providerPresets.find((p) => new URL(p.url).hostname === host);
  } catch {
    return undefined;
  }
}
