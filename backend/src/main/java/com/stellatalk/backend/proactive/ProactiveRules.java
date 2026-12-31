package com.stellatalk.backend.proactive;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.proactive.ProactiveModels.ContextMessage;
import com.stellatalk.backend.proactive.ProactiveModels.PolicyRequest;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Set;
import org.springframework.http.HttpStatus;

final class ProactiveRules {
    private ProactiveRules() { }

    static boolean validId(String id) {
        return id != null && !id.isEmpty() && id.codePointCount(0, id.length()) <= 200
                && !id.equals(".") && !id.equals("..")
                && id.codePoints().noneMatch(c -> Character.isWhitespace(c) || Character.isSpaceChar(c)
                        || Character.isISOControl(c) || Character.getType(c) == Character.FORMAT
                        || Character.getType(c) == Character.SURROGATE || "/\\%?#".indexOf(c) >= 0);
    }

    static void id(String id) { if (!validId(id)) throw invalid(); }

    static PolicyRequest validate(PolicyRequest request, long now) {
        if (request == null || request.version() == null || request.version() < 0 || request.version() == Long.MAX_VALUE
                || !validId(request.personaId()) || request.conversationTitle() == null
                || request.conversationTitle().isBlank() || request.conversationTitle().length() > 200
                || request.conversationTitle().indexOf('\0') >= 0 || request.intervalMinutes() < 15
                || request.intervalMinutes() > 1440 || request.probabilityPercent() < 1 || request.probabilityPercent() > 100
                || request.idleMinutes() < 5 || request.idleMinutes() > 1440 || request.cooldownMinutes() < 15
                || request.cooldownMinutes() > 10080 || request.dailyLimit() < 1 || request.dailyLimit() > 10
                || request.lastUserMessageAt() < 0 || request.timezone() == null || request.timezone().length() > 100)
            throw invalid();
        try {
            ZoneId.of(request.timezone());
            if (request.quietStart() == null || !request.quietStart().matches("[0-2][0-9]:[0-5][0-9]")
                    || request.quietEnd() == null || !request.quietEnd().matches("[0-2][0-9]:[0-5][0-9]")) throw invalid();
            LocalTime.parse(request.quietStart());
            LocalTime.parse(request.quietEnd());
        } catch (java.time.DateTimeException exception) { throw invalid(); }
        return request.activity(context(request.context(), now), Math.min(request.lastUserMessageAt(), now));
    }

    static List<ContextMessage> context(List<ContextMessage> context, long now) {
        if (context == null || context.size() > 12) throw invalid();
        int length = 0;
        for (ContextMessage message : context) {
            if (message == null || message.role() == null || !Set.of("user", "assistant").contains(message.role())
                    || message.content() == null || message.content().length() > 4000 || message.content().indexOf('\0') >= 0
                    || message.createdAt() < 0) throw invalid();
            length += message.content().length();
        }
        if (length > 16000) throw invalid();
        return context.stream().map(message -> new ContextMessage(message.role(), message.content(),
                Math.min(message.createdAt(), now))).toList();
    }

    static boolean quiet(PolicyRequest policy, long now) {
        LocalTime start = LocalTime.parse(policy.quietStart()), end = LocalTime.parse(policy.quietEnd());
        LocalTime time = Instant.ofEpochMilli(now).atZone(ZoneId.of(policy.timezone())).toLocalTime();
        if (start.equals(end)) return false; // Equal endpoints explicitly disable quiet hours.
        return start.isBefore(end)
                ? !time.isBefore(start) && time.isBefore(end)
                : !time.isBefore(start) || time.isBefore(end);
    }

    static String localDate(PolicyRequest policy, long now) {
        return Instant.ofEpochMilli(now).atZone(ZoneId.of(policy.timezone())).toLocalDate().toString();
    }

    static String guard(ProactiveState state, PolicyRequest policy, long now, boolean unread) {
        if (!state.enabled) return "disabled";
        if (quiet(policy, now)) return "quiet_hours";
        if (state.busyUntil > now) return "busy";
        if (now - state.lastUserMessageAt < policy.idleMinutes() * 60000L) return "not_idle";
        if (state.lastSentAt > 0 && now - state.lastSentAt < policy.cooldownMinutes() * 60000L) return "cooldown";
        int today = state.sentLocalDate.equals(localDate(policy, now)) ? state.sentToday : 0;
        if (today >= policy.dailyLimit()) return "daily_limit";
        if (unread) return "unread";
        return "";
    }

    static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "主动消息设置或上下文格式无效，请检查范围与时区。");
    }
}
