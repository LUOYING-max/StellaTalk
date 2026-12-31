package com.stellatalk.backend.proactive;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.proactive.ProactiveModels.ActivityRequest;
import com.stellatalk.backend.proactive.ProactiveModels.InboxPayload;
import com.stellatalk.backend.proactive.ProactiveModels.InboxView;
import com.stellatalk.backend.proactive.ProactiveModels.PolicyRequest;
import com.stellatalk.backend.proactive.ProactiveModels.PolicyPayload;
import com.stellatalk.backend.proactive.ProactiveModels.PolicyView;
import com.stellatalk.backend.vault.VaultCipher;
import com.stellatalk.backend.vault.VaultService;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.function.IntSupplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
public class ProactiveService {
    private final ProactiveStore store;
    private final VaultService vault;
    private final VaultCipher cipher;
    private final ObjectMapper mapper;
    private final ProactiveGenerator generator;
    private final Clock clock;
    private final IntSupplier dice;

    @Autowired
    public ProactiveService(ProactiveStore store, VaultService vault, VaultCipher cipher, ObjectMapper mapper,
            ProactiveGenerator generator, Clock clock) {
        this(store, vault, cipher, mapper, generator, clock, () -> new SecureRandom().nextInt(100) + 1);
    }

    ProactiveService(ProactiveStore store, VaultService vault, VaultCipher cipher, ObjectMapper mapper,
            ProactiveGenerator generator, Clock clock, IntSupplier dice) {
        this.store = store;
        this.vault = vault;
        this.cipher = cipher;
        this.mapper = mapper;
        this.generator = generator;
        this.clock = clock;
        this.dice = dice;

    }

    public List<PolicyView> list(String owner) {
        cipher.requireAvailable();
        return store.list(owner).stream().map(this::view).toList();
    }

    public PolicyView save(String owner, String conversationId, PolicyRequest submitted) {
        ProactiveRules.id(conversationId);
        PolicyRequest request = ProactiveRules.validate(submitted, now());
        cipher.requireAvailable();
        if (request.enabled()) cloudConfiguration(owner, request);
        return store.locked(owner, () -> {
            for (ProactiveState other : store.list(owner)) {
                if (!other.conversationId.equals(conversationId)
                        && config(other).personaId().equals(request.personaId()))
                    throw new ApiException(HttpStatus.CONFLICT, "PROACTIVE_CONFLICT",
                            "已为该伙伴设置主动来信，请编辑已有规则。");
            }
            ProactiveState state = store.find(owner, conversationId).orElse(null);
            long current = state == null ? 0 : state.version;
            if (current != request.version()) throw conflict();
            if (state == null && store.list(owner).size() >= 20)
                throw new ApiException(HttpStatus.CONFLICT, "PROACTIVE_LIMIT", "最多可为 20 个私聊开启主动消息。");
            if (state == null) state = new ProactiveState(owner, conversationId);
            long now = now();
            PolicyRequest previousConfig = state.version == 0 ? null : config(state);
            var context = request.lastUserMessageAt() < state.lastUserMessageAt
                    ? previousConfig.context() : request.context();
            if (previousConfig == null || request.probabilityPercent() != previousConfig.probabilityPercent()
                    || (!state.enabled && request.enabled())) state.consecutiveMisses = 0;
            state.version++;
            state.activityRevision++;
            state.enabled = request.enabled();
            // A stale device cannot move last-user activity backwards.
            state.lastUserMessageAt = Math.max(state.lastUserMessageAt, request.lastUserMessageAt());
            PolicyRequest saved = request.activity(context, state.lastUserMessageAt);
            state.nextCheckAt = now + request.intervalMinutes() * 60000L;
            state.lastOutcome = state.enabled ? "not_idle" : "disabled";
            state.errorMessage = "";
            state.lastRoll = null;
            state.lastProbabilityPercent = 0;
            state.leaseId = null;
            state.leaseUntil = 0;
            state.updatedAt = now;
            persist(state, saved);
            return view(state);
        });
    }

    public PolicyView activity(String owner, String conversationId, ActivityRequest request) {
        ProactiveRules.id(conversationId);
        long now = now();
        if (request == null || request.lastUserMessageAt() == null || request.lastUserMessageAt() < 0
                || request.busyUntil() == null || request.busyUntil() < 0) throw ProactiveRules.invalid();
        var context = ProactiveRules.context(request.context(), now);
        long lastUser = Math.min(request.lastUserMessageAt(), now);
        long busyUntil = Math.min(request.busyUntil(), now + 10 * 60000L);
        return store.locked(owner, () -> {
            ProactiveState state = find(owner, conversationId);
            // Offline devices may replay older activity. Do not replace newer context or clear its busy guard.
            if (lastUser < state.lastUserMessageAt) return view(state);
            PolicyRequest previous = config(state);
            boolean changed = lastUser != state.lastUserMessageAt || !context.equals(previous.context());
            boolean becameBusy = busyUntil > now && state.busyUntil <= now;
            // Identical heartbeats must not cancel a generation or erase its last roll/outcome.
            if (!changed && !becameBusy && (busyUntil == state.busyUntil
                    || (busyUntil <= now && state.busyUntil <= now))) return view(state);
            PolicyRequest config = previous.activity(context, lastUser);
            state.lastUserMessageAt = lastUser;
            state.busyUntil = busyUntil;
            if (changed || becameBusy) {
                state.activityRevision++;
                state.leaseId = null;
                state.leaseUntil = 0;
                state.lastRoll = null;
                state.lastProbabilityPercent = 0;
                if (state.enabled) state.lastOutcome = busyUntil > now ? "busy" : "not_idle";
            }
            state.updatedAt = now;
            persist(state, config);
            return view(state);
        });
    }

    public void delete(String owner, String conversationId) {
        ProactiveRules.id(conversationId);
        store.locked(owner, () -> { store.delete(owner, conversationId); return null; });
    }

    public List<InboxView> inbox(String owner) {
        cipher.requireAvailable();
        return store.inbox(owner).stream().map(row -> {
            InboxPayload payload = decode(owner, "proactive-inbox", row.id(), 1, row.ciphertext(), InboxPayload.class);
            return new InboxView(row.id(), row.conversationId(), payload.personaId(), payload.senderName(),
                    payload.avatar(), payload.content(), row.createdAt(), row.readAt(), payload.notificationsEnabled());
        }).toList();
    }

    public void read(String owner, String id) {
        ProactiveRules.id(id);
        store.locked(owner, () -> { store.read(owner, id, now()); return null; });
    }

    public PolicyView roll(String owner, String conversationId) {
        ProactiveRules.id(conversationId);
        run(owner, conversationId, true);
        return view(find(owner, conversationId));
    }

    List<ProactiveStore.Due> due() { return store.due(now()); }

    /** Claims are committed before any provider I/O; publication rechecks all revisions. */
    void run(String owner, String conversationId, boolean manual) {
        Claim claim = store.locked(owner, () -> claim(owner, conversationId, manual));
        if (claim == null) return;
        try {
            var source = cloudConfiguration(owner, claim.config());
            String content = generator.generate(source.persona(), source.connection(), claim.config().context(),
                    Instant.ofEpochMilli(now()), claim.config().timezone());
            publish(claim, source.persona(), content, null);
        } catch (RuntimeException exception) {
            publish(claim, null, null, exception);
        }
    }

    private Claim claim(String owner, String conversationId, boolean manual) {
        ProactiveState state = store.find(owner, conversationId).orElse(null);
        if (state == null) {
            if (manual) throw notFound();
            return null;
        }
        long now = now();
        PolicyRequest config = config(state);
        if (state.leaseUntil > now) {
            if (manual) throw new ApiException(HttpStatus.CONFLICT, "PROACTIVE_BUSY", "该伙伴正在准备主动消息，请稍后再试。");
            return null;
        }
        if (!manual && (!state.enabled || state.nextCheckAt > now)) return null;
        if (manual && state.lastManualAt > 0 && now - state.lastManualAt < 60000)
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMIT", "每分钟最多手动摇一次，请稍后再试。");
        if (manual) state.lastManualAt = now;
        state.nextCheckAt = now + config.intervalMinutes() * 60000L;
        state.lastCheckedAt = now;
        state.errorMessage = "";
        state.lastRoll = null;
        state.lastProbabilityPercent = 0;
        state.leaseId = null;
        state.leaseUntil = 0;
        state.updatedAt = now;
        String guard = ProactiveRules.guard(state, config, now, store.hasUnread(owner, conversationId));
        if (!guard.isEmpty()) {
            state.lastOutcome = guard;
            state.leaseId = null;
            state.leaseUntil = 0;
            persist(state, config);
            return null;
        }
        int roll = dice.getAsInt();
        if (roll < 1 || roll > 100) throw new IllegalStateException("Invalid random draw");
        state.lastRoll = roll;
        state.lastProbabilityPercent = effectiveProbability(state, config);
        if (roll > state.lastProbabilityPercent) {
            state.lastOutcome = "miss";
            state.consecutiveMisses++;
            persist(state, config);
            return null;
        }
        state.leaseId = UUID.randomUUID().toString();
        state.leaseUntil = now + 120000;
        state.lastOutcome = "generating";
        persist(state, config);
        return new Claim(owner, conversationId, state.version, state.activityRevision, state.leaseId, config);
    }

    private void publish(Claim claim, JsonNode persona, String content, RuntimeException failure) {
        store.locked(claim.owner(), () -> {
            ProactiveState state = store.find(claim.owner(), claim.conversationId()).orElse(null);
            long now = now();
            if (state == null || state.version != claim.version() || state.activityRevision != claim.activityRevision()
                    || !claim.leaseId().equals(state.leaseId)) return null;
            PolicyRequest currentConfig = config(state);
            String guard = ProactiveRules.guard(state, currentConfig, now,
                    store.hasUnread(claim.owner(), claim.conversationId()));
            if (!guard.isEmpty() || state.leaseUntil <= now) {
                state.lastOutcome = guard.isEmpty() ? "failed" : guard;
                state.errorMessage = guard.isEmpty() ? "生成已超时，本次未投递。" : "";
            } else if (failure != null || content == null || content.isBlank()) {
                state.lastOutcome = "failed";
                state.errorMessage = safeFailure(failure);
            } else if (!store.makeInboxRoom(claim.owner())) {
                state.lastOutcome = "unread";
            } else {
                String messageId = UUID.randomUUID().toString();
                PolicyRequest policy = claim.config();
                InboxPayload payload = new InboxPayload(policy.personaId(), persona.path("name").asText("AI 伙伴"),
                        persona.path("avatar").asText(""), content, policy.notificationsEnabled());
                store.insertInbox(new ProactiveStore.InboxRow(claim.owner(), messageId, claim.conversationId(), now,
                        null, encode(claim.owner(), "proactive-inbox", messageId, 1, payload)));
                // 实时推送暂缓：保持定时生成、收件箱补收和系统通知；未启用第三方推送。
                String date = ProactiveRules.localDate(policy, now);
                state.sentToday = (date.equals(state.sentLocalDate) ? state.sentToday : 0) + 1;
                state.sentLocalDate = date;
                state.lastSentAt = now;
                state.lastOutcome = "generated";
                state.consecutiveMisses = 0;
            }
            state.leaseId = null;
            state.leaseUntil = 0;
            state.updatedAt = now;
            persist(state, currentConfig);
            return null;
        });
    }

    private record Claim(String owner, String conversationId, long version, long activityRevision,
            String leaseId, PolicyRequest config) { }
    private record Source(JsonNode persona, JsonNode connection) { }

    private Source cloudConfiguration(String owner, PolicyRequest config) {
        JsonNode persona = vault.readPrivateRecord(owner, "persona", config.personaId());
        String connectionId = persona.path("connectionId").asText("");
        if (connectionId.isBlank()) throw new ApiException(HttpStatus.CONFLICT, "PROACTIVE_NOT_SYNCED", "该伙伴尚未配置 AI 连接。");
        JsonNode connection = vault.readPrivateRecord(owner, "connection", connectionId);
        generator.validateConnection(connection);
        return new Source(persona, connection);
    }

    private PolicyRequest config(ProactiveState state) {
        PolicyPayload payload = decode(state.owner, "proactive-policy", state.conversationId, state.version,
                state.ciphertext, PolicyPayload.class);
        state.consecutiveMisses = payload.consecutiveMisses();
        state.lastProbabilityPercent = payload.lastProbabilityPercent();
        return payload.config();
    }

    private int effectiveProbability(ProactiveState state, PolicyRequest policy) {
        return Math.min(100, policy.probabilityPercent() + state.consecutiveMisses * 10);
    }

    private void persist(ProactiveState state, PolicyRequest config) {
        state.ciphertext = encode(state.owner, "proactive-policy", state.conversationId, state.version,
                new PolicyPayload(config, state.consecutiveMisses, state.lastProbabilityPercent));
        store.save(state);
    }

    private PolicyView view(ProactiveState state) {
        PolicyRequest config = config(state);
        return new PolicyView(state.conversationId, config.personaId(), config.conversationTitle(), state.enabled,
                config.intervalMinutes(), config.probabilityPercent(), config.idleMinutes(), config.cooldownMinutes(),
                config.dailyLimit(), config.timezone(), config.quietStart(), config.quietEnd(), config.notificationsEnabled(),
                state.version, state.nextCheckAt, state.lastSentAt, state.lastUserMessageAt, state.lastRoll, state.lastOutcome,
                state.lastCheckedAt, state.errorMessage,
                state.sentLocalDate.equals(ProactiveRules.localDate(config, now())) ? state.sentToday : 0,
                effectiveProbability(state, config), state.consecutiveMisses, state.lastProbabilityPercent);
    }

    private ProactiveState find(String owner, String conversationId) {
        return store.find(owner, conversationId).orElseThrow(this::notFound);
    }

    private String encode(String owner, String kind, String id, long version, Object value) {
        try { return cipher.encrypt(owner, kind, id, version, mapper.writeValueAsString(value)); }
        catch (JsonProcessingException exception) { throw unavailable(); }
    }
    private <T> T decode(String owner, String kind, String id, long version, String encrypted, Class<T> type) {
        try { return mapper.readValue(cipher.decrypt(owner, kind, id, version, encrypted), type); }
        catch (JsonProcessingException exception) { throw unavailable(); }
    }
    private long now() { return clock.millis(); }
    private ApiException notFound() { return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "主动消息设置不存在。"); }
    private ApiException conflict() { return new ApiException(HttpStatus.CONFLICT, "PROACTIVE_CONFLICT", "主动消息设置已在其他设备更新，请刷新后重试。"); }
    private ApiException unavailable() { return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "PROACTIVE_UNAVAILABLE", "主动消息存储暂不可用，请稍后重试。"); }
    private String safeFailure(RuntimeException failure) {
        if (failure instanceof ApiException api && api.getCode().equals("PROACTIVE_NOT_SYNCED"))
            return "请同步伙伴及 AI 连接后重新开启。";
        return "本次生成未成功，未发送消息；下次检查会重新摇骰子。请检查云端连接及服务状态。";
    }
}
