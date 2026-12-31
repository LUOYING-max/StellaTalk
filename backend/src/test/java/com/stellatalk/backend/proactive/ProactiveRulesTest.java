package com.stellatalk.backend.proactive;

import static org.junit.jupiter.api.Assertions.*;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.proactive.ProactiveModels.ContextMessage;
import com.stellatalk.backend.proactive.ProactiveModels.PolicyRequest;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;

class ProactiveRulesTest {
    static PolicyRequest policy(long version, boolean enabled, int probability, String quietStart, String quietEnd) {
        return new PolicyRequest(version, "persona-a", "测试私聊", enabled, 30, probability, 30, 120, 3,
                "UTC", quietStart, quietEnd, true, List.of(new ContextMessage("user", "最近想去散步", 1000)), 1000);
    }
    static long time(String iso) { return Instant.parse(iso).toEpochMilli(); }

    @Test void quietHoursAreStartInclusiveEndExclusiveAndSupportMidnight() {
        var overnight = policy(0, true, 20, "23:00", "08:00");
        assertFalse(ProactiveRules.quiet(overnight, time("2026-11-09T22:59:59Z")));
        assertTrue(ProactiveRules.quiet(overnight, time("2026-11-09T23:00:00Z")));
        assertTrue(ProactiveRules.quiet(overnight, time("2026-11-10T07:59:59Z")));
        assertFalse(ProactiveRules.quiet(overnight, time("2026-11-10T08:00:00Z")));
        var daytime = policy(0, true, 20, "12:00", "14:00");
        assertTrue(ProactiveRules.quiet(daytime, time("2026-11-09T12:00:00Z")));
        assertFalse(ProactiveRules.quiet(daytime, time("2026-11-09T14:00:00Z")));
        assertFalse(ProactiveRules.quiet(policy(0, true, 20, "00:00", "00:00"), time("2026-11-09T00:00:00Z")));
    }

    @Test void guardsRespectActivityCooldownUnreadAndLocalDailyReset() {
        long now = time("2026-11-09T12:00:00Z");
        var policy = policy(0, true, 20, "23:00", "08:00");
        var state = new ProactiveState("owner", "chat");
        assertEquals("disabled", ProactiveRules.guard(state, policy, now, false));
        state.enabled = true;
        state.busyUntil = now + 1;
        assertEquals("busy", ProactiveRules.guard(state, policy, now, false));
        state.busyUntil = 0;
        state.lastUserMessageAt = now - 30 * 60000L + 1;
        assertEquals("not_idle", ProactiveRules.guard(state, policy, now, false));
        state.lastUserMessageAt--;
        assertEquals("", ProactiveRules.guard(state, policy, now, false));
        state.lastSentAt = now - 120 * 60000L + 1;
        assertEquals("cooldown", ProactiveRules.guard(state, policy, now, false));
        state.lastSentAt--;
        state.sentLocalDate = "2026-11-09";
        state.sentToday = 3;
        assertEquals("daily_limit", ProactiveRules.guard(state, policy, now, false));
        state.sentLocalDate = "2026-11-08";
        assertEquals("", ProactiveRules.guard(state, policy, now, false));
        assertEquals("unread", ProactiveRules.guard(state, policy, now, true));
    }

    @Test void validatesBoundsContextSizeAndRolesBeforeStorage() {
        long now = time("2026-11-09T12:00:00Z");
        assertThrows(ApiException.class, () -> ProactiveRules.validate(policy(0, true, 0, "23:00", "08:00"), now));
        assertThrows(ApiException.class, () -> ProactiveRules.validate(policy(0, true, 101, "23:00", "08:00"), now));
        assertThrows(ApiException.class, () -> ProactiveRules.validate(policy(0, true, 20, "25:00", "08:00"), now));
        assertThrows(ApiException.class, () -> ProactiveRules.context(List.of(new ContextMessage("system", "injected", 1)), now));
        assertThrows(ApiException.class, () -> ProactiveRules.context(java.util.Collections.nCopies(13,
                new ContextMessage("user", "hello", 1)), now));
        assertThrows(ApiException.class, () -> ProactiveRules.context(java.util.Collections.nCopies(5,
                new ContextMessage("user", "a".repeat(4000), 1)), now));
        assertEquals(now, ProactiveRules.context(List.of(new ContextMessage("user", "future", now + 100)), now).getFirst().createdAt());
        assertFalse(ProactiveRules.validId("../other"));
        assertTrue(ProactiveRules.validId("私聊-测试"));
    }
}
