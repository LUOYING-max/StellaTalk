package com.stellatalk.backend.proactive;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.proactive.ProactiveModels.ActivityRequest;
import com.stellatalk.backend.proactive.ProactiveModels.ContextMessage;
import com.stellatalk.backend.proactive.ProactiveModels.PolicyRequest;
import com.stellatalk.backend.vault.VaultCipher;
import com.stellatalk.backend.vault.VaultService;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

class ProactiveServiceTest {
    private final ProactiveStore store = mock(ProactiveStore.class);
    private final VaultService vault = mock(VaultService.class);
    private final ProactiveGenerator generator = mock(ProactiveGenerator.class);
    private final ObjectMapper mapper = new ObjectMapper();
    private final VaultCipher cipher = new VaultCipher("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", new MockEnvironment());
    private final Map<String, ProactiveState> policies = new HashMap<>();
    private final List<ProactiveStore.InboxRow> inbox = new ArrayList<>();
    private final MutableClock clock = new MutableClock();
    private final AtomicInteger draw = new AtomicInteger(20);
    private ProactiveService service;
    private int lockDepth;

    private static class MutableClock extends Clock {
        long current = Instant.parse("2026-11-09T12:00:00Z").toEpochMilli();
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return Instant.ofEpochMilli(current); }
        @Override public long millis() { return current; }
    }

    @BeforeEach void setup() {
        service = new ProactiveService(store, vault, cipher, mapper, generator, clock, draw::get);
        when(store.locked(anyString(), any())).thenAnswer(call -> {
            lockDepth++;
            try { return call.<Supplier<?>>getArgument(1).get(); }
            finally { lockDepth--; }
        });
        when(store.find(anyString(), anyString())).thenAnswer(call -> Optional.ofNullable(policies.get(call.getArgument(0) + ":" + call.getArgument(1))));
        when(store.list(anyString())).thenAnswer(call -> policies.values().stream().filter(row -> row.owner.equals(call.getArgument(0))).toList());
        doAnswer(call -> {
            ProactiveState state = call.getArgument(0);
            policies.put(state.owner + ":" + state.conversationId, state);
            return null;
        }).when(store).save(any());
        doAnswer(call -> { policies.remove(call.getArgument(0) + ":" + call.getArgument(1)); return null; }).when(store).delete(anyString(), anyString());
        when(store.inbox(anyString())).thenAnswer(call -> inbox.stream().filter(row -> row.owner().equals(call.getArgument(0))).toList());
        when(store.hasUnread(anyString(), anyString())).thenAnswer(call -> inbox.stream().anyMatch(row -> row.owner().equals(call.getArgument(0))
                && row.conversationId().equals(call.getArgument(1)) && row.readAt() == null));
        when(store.makeInboxRoom(anyString())).thenReturn(true);
        doAnswer(call -> { inbox.add(call.getArgument(0)); return null; }).when(store).insertInbox(any());
        ObjectNode persona = mapper.createObjectNode().put("name", "伙伴").put("avatar", "星")
                .put("connectionId", "connection-a");
        when(vault.readPrivateRecord(anyString(), eq("persona"), eq("persona-a"))).thenReturn(persona);
        when(vault.readPrivateRecord(anyString(), eq("connection"), eq("connection-a"))).thenReturn(mapper.createObjectNode());
        when(generator.generate(any(), any(), anyList(), any(), anyString())).thenAnswer(call -> {
            assertEquals(0, lockDepth, "Network calls must happen after database transaction commits");
            return "想到你上次说想散步，今天有想去的地方吗？";
        });
    }

    private PolicyRequest request(long version, boolean enabled) {
        return ProactiveRulesTest.policy(version, enabled, 20, "23:00", "08:00");
    }
    private ProactiveState state() { return policies.get("owner-a:chat-a"); }

    @Test void saveEncryptsContextAndOptimisticallyRejectsStaleOrCrossOwnerWrites() {
        var saved = service.save("owner-a", "chat-a", request(0, true));
        assertEquals(1, saved.version());
        assertEquals(clock.current + 30 * 60000L, saved.nextCheckAt());
        assertFalse(state().ciphertext.contains("最近想去散步"));
        assertFalse(state().ciphertext.contains("测试私聊"));
        assertEquals("PROACTIVE_CONFLICT", assertThrows(ApiException.class,
                () -> service.save("owner-a", "chat-a", request(0, true))).getCode());
        assertTrue(service.list("owner-b").isEmpty());
        service.save("owner-b", "chat-a", request(0, true));
        assertEquals(2, policies.size());
        assertFalse(service.list("owner-a").getFirst().toString().contains("最近想去散步"));
    }

    @Test void probabilityBoundaryPublishesOneEncryptedMessageAndUnreadBlocksFurtherInitiation() {
        service.save("owner-a", "chat-a", request(0, true));
        assertEquals("generated", service.roll("owner-a", "chat-a").lastOutcome());
        assertEquals(20, state().lastRoll);
        assertEquals(1, inbox.size());
        assertFalse(inbox.getFirst().ciphertext().contains("想到你"));
        var message = service.inbox("owner-a").getFirst();
        assertEquals("伙伴", message.senderName());
        assertEquals("persona-a", message.personaId());
        assertEquals("chat-a", message.conversationId());
        assertTrue(service.inbox("owner-b").isEmpty());
        clock.current += 121 * 60000L;
        assertEquals("unread", service.roll("owner-a", "chat-a").lastOutcome());
        assertEquals(1, inbox.size());
        verify(generator, times(1)).generate(any(), any(), anyList(), any(), anyString());
    }

    @Test void missSchedulesOnlyOneFutureCheckWithoutCatchUpAndManualRollCannotSpam() {
        service.save("owner-a", "chat-a", request(0, true));
        draw.set(21);
        assertEquals("miss", service.roll("owner-a", "chat-a").lastOutcome());
        assertEquals("RATE_LIMIT", assertThrows(ApiException.class, () -> service.roll("owner-a", "chat-a")).getCode());
        service.run("owner-a", "chat-a", false);
        verify(generator, never()).generate(any(), any(), anyList(), any(), anyString());
        clock.current += 5 * 86400000L;
        service.run("owner-a", "chat-a", false);
        long next = state().nextCheckAt;
        assertEquals(clock.current + 30 * 60000L, next);
        service.run("owner-a", "chat-a", false);
        assertEquals(next, state().nextCheckAt);
    }

    @Test void activityClampsFutureTimesRejectsStaleContextAndInvalidatesInflightResults() {
        service.save("owner-a", "chat-a", request(0, true));
        when(generator.generate(any(), any(), anyList(), any(), anyString())).thenAnswer(call -> {
            service.activity("owner-a", "chat-a", new ActivityRequest(clock.current + 86400000L, Long.MAX_VALUE,
                    List.of(new ContextMessage("user", "刚刚有新消息", clock.current))));
            return "旧上下文回复，不应出现";
        });
        var view = service.roll("owner-a", "chat-a");
        assertEquals("busy", view.lastOutcome());
        assertEquals(clock.current, view.lastUserMessageAt());
        assertEquals(clock.current + 10 * 60000L, state().busyUntil);
        assertTrue(inbox.isEmpty());
        long revision = state().activityRevision;
        service.activity("owner-a", "chat-a", new ActivityRequest(1000L, 0L, List.of()));
        assertEquals(revision, state().activityRevision);
        assertEquals(clock.current + 10 * 60000L, state().busyUntil);
    }

    @Test void disablingOrDeletingDuringProviderCallCannotPublishAnOldReply() {
        service.save("owner-a", "chat-a", request(0, true));
        when(generator.generate(any(), any(), anyList(), any(), anyString())).thenAnswer(call -> {
            service.save("owner-a", "chat-a", request(1, false));
            return "已经关闭，不能发送";
        });
        assertEquals("disabled", service.roll("owner-a", "chat-a").lastOutcome());
        assertTrue(inbox.isEmpty());
        service.save("owner-a", "chat-a", request(2, true));
        clock.current += 60000;
        doAnswer(call -> {
            service.delete("owner-a", "chat-a");
            return "已删除，不能发送";
        }).when(generator).generate(any(), any(), anyList(), any(), anyString());
        service.run("owner-a", "chat-a", true);
        assertTrue(inbox.isEmpty());
        assertTrue(service.list("owner-a").isEmpty());
    }

    @Test void failedProviderAndFullUnreadInboxNeverIncrementSuccessfulDailyBudget() {
        service.save("owner-a", "chat-a", request(0, true));
        when(generator.generate(any(), any(), anyList(), any(), anyString())).thenThrow(new IllegalStateException("secret-provider-key"));
        var failed = service.roll("owner-a", "chat-a");
        assertEquals("failed", failed.lastOutcome());
        assertFalse(failed.errorMessage().contains("secret-provider-key"));
        assertEquals(0, failed.sentToday());
        assertTrue(inbox.isEmpty());
        clock.current += 60000;
        doReturn("正常回复").when(generator).generate(any(), any(), anyList(), any(), anyString());
        when(store.makeInboxRoom("owner-a")).thenReturn(false);
        assertEquals("unread", service.roll("owner-a", "chat-a").lastOutcome());
        assertEquals(0, state().sentToday);
        assertTrue(inbox.isEmpty());
    }

    @Test void activeLeaseAndDuplicateScanNeverStartTwoGenerations() {
        service.save("owner-a", "chat-a", request(0, true));
        clock.current += 30 * 60000L;
        when(generator.generate(any(), any(), anyList(), any(), anyString())).thenAnswer(call -> {
            service.run("owner-a", "chat-a", false);
            return "只发送一次";
        });
        service.run("owner-a", "chat-a", false);
        service.run("owner-a", "chat-a", false);
        assertEquals(1, inbox.size());
        verify(generator, times(1)).generate(any(), any(), anyList(), any(), anyString());
    }

    @Test void readIsIdempotentAccountScopedAndHasNoDeliveryAcknowledgement() {
        service.read("owner-a", "message-id");
        service.read("owner-a", "message-id");
        verify(store, times(2)).read("owner-a", "message-id", clock.current);
        verify(store, never()).read(eq("owner-b"), anyString(), anyLong());
        verify(store, never()).delete(anyString(), anyString());
    }

    @Test void eachMissAddsTenPercentagePointsCapsAtHundredAndSuccessfulDeliveryResets() {
        service.save("owner-a", "chat-a", request(0, true));
        draw.set(100);
        for (int misses = 1; misses <= 8; misses++) {
            var view = service.roll("owner-a", "chat-a");
            assertEquals("miss", view.lastOutcome());
            assertEquals(misses, view.consecutiveMisses());
            assertEquals(20 + (misses - 1) * 10, view.lastProbabilityPercent());
            assertEquals(Math.min(100, 20 + misses * 10), view.currentProbabilityPercent());
            assertFalse(state().ciphertext.contains("consecutiveMisses"));
            clock.current += 61000;
        }
        var hit = service.roll("owner-a", "chat-a");
        assertEquals("generated", hit.lastOutcome());
        assertEquals(100, hit.lastProbabilityPercent());
        assertEquals(0, hit.consecutiveMisses());
        assertEquals(20, hit.currentProbabilityPercent());
    }

    @Test void guardAndGenerationFailurePreserveMissStreakButReenableOrBaseChangeResetIt() {
        service.save("owner-a", "chat-a", request(0, true));
        draw.set(100);
        assertEquals(30, service.roll("owner-a", "chat-a").currentProbabilityPercent());
        clock.current += 61000;
        service.activity("owner-a", "chat-a", new ActivityRequest(clock.current, clock.current + 120000, List.of()));
        var busy = service.roll("owner-a", "chat-a");
        assertEquals("busy", busy.lastOutcome());
        assertEquals(1, busy.consecutiveMisses());
        assertEquals(30, busy.currentProbabilityPercent());
        clock.current += 31 * 60000L;
        draw.set(20);
        doThrow(new IllegalStateException("upstream-secret")).when(generator).generate(any(), any(), anyList(), any(), anyString());
        var failed = service.roll("owner-a", "chat-a");
        assertEquals("failed", failed.lastOutcome());
        assertEquals(1, failed.consecutiveMisses());
        assertEquals(30, failed.currentProbabilityPercent());
        service.save("owner-a", "chat-a", request(1, false));
        assertEquals(1, service.list("owner-a").getFirst().consecutiveMisses());
        assertEquals(0, service.save("owner-a", "chat-a", request(2, true)).consecutiveMisses());
        var changed = ProactiveRulesTest.policy(3, true, 50, "23:00", "08:00");
        assertEquals(50, service.save("owner-a", "chat-a", changed).currentProbabilityPercent());
    }

    @Test void unchangedHeartbeatPreservesRollOutcomeAndDoesNotDiscardInflightGeneration() {
        service.save("owner-a", "chat-a", request(0, true));
        draw.set(100);
        var miss = service.roll("owner-a", "chat-a");
        long revision = state().activityRevision;
        long updated = state().updatedAt;
        clock.current += 61000;
        var unchanged = new ActivityRequest(1000L, 0L, request(0, true).context());
        var afterHeartbeat = service.activity("owner-a", "chat-a", unchanged);
        assertEquals("miss", afterHeartbeat.lastOutcome());
        assertEquals(miss.lastRoll(), afterHeartbeat.lastRoll());
        assertEquals(revision, state().activityRevision);
        assertEquals(updated, state().updatedAt);
        draw.set(20);
        doAnswer(call -> {
            service.activity("owner-a", "chat-a", unchanged);
            return "正常投递";
        }).when(generator).generate(any(), any(), anyList(), any(), anyString());
        assertEquals("generated", service.roll("owner-a", "chat-a").lastOutcome());
        assertEquals(1, inbox.size());
    }

    @Test void busyRenewalDoesNotInventNewActivityOrEraseTheLastOutcome() {
        service.save("owner-a", "chat-a", request(0, true));
        var context = request(0, true).context();
        service.activity("owner-a", "chat-a", new ActivityRequest(1000L, clock.current + 120000, context));
        long revision = state().activityRevision;
        clock.current += 60000;
        service.activity("owner-a", "chat-a", new ActivityRequest(1000L, clock.current + 120000, context));
        assertEquals(revision, state().activityRevision);
        assertEquals("busy", state().lastOutcome);
        assertEquals(clock.current + 120000, state().busyUntil);
    }

    @Test void onePersonaCannotAcquireDuplicateRulesFromDifferentDevicesConversationIds() {
        service.save("owner-a", "phone-chat", request(0, true));
        ApiException conflict = assertThrows(ApiException.class,
                () -> service.save("owner-a", "desktop-chat", request(0, true)));
        assertEquals("PROACTIVE_CONFLICT", conflict.getCode());
        assertEquals(1, service.list("owner-a").size());
        service.save("owner-a", "phone-chat", request(1, false));
        assertThrows(ApiException.class, () -> service.save("owner-a", "desktop-chat", request(0, true)));
        assertEquals(1, service.list("owner-a").size());
        assertEquals(1, service.save("owner-b", "desktop-chat", request(0, true)).version());
    }
}
