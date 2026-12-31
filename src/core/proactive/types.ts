export interface ProactiveConfig {
  personaId: string;
  conversationTitle: string;
  enabled: boolean;
  intervalMinutes: number;
  probabilityPercent: number;
  idleMinutes: number;
  cooldownMinutes: number;
  dailyLimit: number;
  timezone: string;
  quietStart: string;
  quietEnd: string;
  notificationsEnabled: boolean;
}

export interface ProactivePolicy extends ProactiveConfig {
  conversationId: string;
  version: number;
  nextCheckAt: number;
  lastSentAt: number;
  lastUserMessageAt: number;
  lastRoll: number | null;
  lastOutcome: string;
  lastCheckedAt: number;
  errorMessage: string;
  sentToday: number;
  currentProbabilityPercent: number;
  consecutiveMisses: number;
  lastProbabilityPercent: number;
}

export interface ProactiveInboxMessage {
  id: string;
  conversationId: string;
  personaId: string;
  senderName: string;
  avatar: string;
  content: string;
  createdAt: number;
  readAt: number | null;
  notificationsEnabled: boolean;
}

export interface ProactiveContextMessage {
  role: "user" | "assistant";
  content: string;
  createdAt: number;
}

export const proactiveOutcomes: Record<string, string> = {
  disabled: "已暂停",
  quiet_hours: "免打扰时段，已跳过",
  busy: "正在聊天，已跳过",
  not_idle: "还没到空闲时间",
  cooldown: "主动来信间隔未到",
  daily_limit: "今日来信已达上限",
  unread: "上一条主动来信尚未读",
  miss: "本次未命中",
  generated: "已发来消息",
  failed: "生成失败，等待下次检查",
  generating: "正在准备来信",
};

export function inQuietHours(
  policy: Pick<ProactiveConfig, "timezone" | "quietStart" | "quietEnd">,
  now = Date.now(),
): boolean {
  if (policy.quietStart === policy.quietEnd) return false;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: policy.timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const time = `${parts.find((part) => part.type === "hour")?.value}:${parts.find((part) => part.type === "minute")?.value}`;
    return policy.quietStart < policy.quietEnd
      ? time >= policy.quietStart && time < policy.quietEnd
      : time >= policy.quietStart || time < policy.quietEnd;
  } catch {
    return true;
  }
}
