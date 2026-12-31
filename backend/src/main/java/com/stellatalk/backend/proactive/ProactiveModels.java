package com.stellatalk.backend.proactive;

import java.util.List;

/** DTOs intentionally redact private text from diagnostic string representations. */
public final class ProactiveModels {
    private ProactiveModels() { }

    public record ContextMessage(String role, String content, long createdAt) {
        @Override public String toString() { return "ContextMessage[role=" + role + ", content=[REDACTED]]"; }
    }

    public record PolicyRequest(Long version, String personaId, String conversationTitle, boolean enabled,
            int intervalMinutes, int probabilityPercent, int idleMinutes, int cooldownMinutes, int dailyLimit,
            String timezone, String quietStart, String quietEnd, boolean notificationsEnabled,
            List<ContextMessage> context, long lastUserMessageAt) {
        @Override public String toString() { return "PolicyRequest[version=" + version + ", private=[REDACTED]]"; }

        PolicyRequest activity(List<ContextMessage> messages, long lastUserAt) {
            return new PolicyRequest(version, personaId, conversationTitle, enabled, intervalMinutes,
                    probabilityPercent, idleMinutes, cooldownMinutes, dailyLimit, timezone, quietStart, quietEnd,
                    notificationsEnabled, messages, lastUserAt);
        }
    }

    public record ActivityRequest(Long lastUserMessageAt, Long busyUntil, List<ContextMessage> context) {
        @Override public String toString() { return "ActivityRequest[private=[REDACTED]]"; }
    }

    public record PolicyView(String conversationId, String personaId, String conversationTitle, boolean enabled,
            int intervalMinutes, int probabilityPercent, int idleMinutes, int cooldownMinutes, int dailyLimit,
            String timezone, String quietStart, String quietEnd, boolean notificationsEnabled, long version,
            long nextCheckAt, long lastSentAt, long lastUserMessageAt, Integer lastRoll, String lastOutcome,
            long lastCheckedAt, String errorMessage, int sentToday, int currentProbabilityPercent,
            int consecutiveMisses, int lastProbabilityPercent) { }

    record PolicyPayload(PolicyRequest config, int consecutiveMisses, int lastProbabilityPercent) {
        @Override public String toString() { return "PolicyPayload[private=[REDACTED]]"; }
    }

    public record InboxPayload(String personaId, String senderName, String avatar, String content,
            boolean notificationsEnabled) {
        @Override public String toString() { return "InboxPayload[private=[REDACTED]]"; }
    }

    public record InboxView(String id, String conversationId, String personaId, String senderName, String avatar,
            String content, long createdAt, Long readAt, boolean notificationsEnabled) {
        @Override public String toString() { return "InboxView[id=" + id + ", private=[REDACTED]]"; }
    }
}
