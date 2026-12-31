package com.stellatalk.backend.vault;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.user.UserRepository;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class VaultService {
    private final VaultEntryRepository entries;
    private final UserRepository users;
    private final VaultCipher cipher;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final int maximumEntries;
    private final long maximumStoredBytes;

    public VaultService(VaultEntryRepository entries, UserRepository users, VaultCipher cipher, ObjectMapper mapper,
            Clock clock, @Value("${app.vault.max-entries:500}") int maximumEntries,
            @Value("${app.vault.max-stored-bytes:134217728}") long maximumStoredBytes) {
        this.entries = entries;
        this.users = users;
        this.cipher = cipher;
        this.mapper = mapper;
        this.clock = clock;
        this.maximumEntries = Math.max(1, maximumEntries);
        this.maximumStoredBytes = Math.max(1, maximumStoredBytes);
    }

    @Transactional(readOnly = true)
    public List<EntryView> list(String owner) {
        cipher.requireAvailable();
        if (!users.existsById(owner)) throw notFound();
        return entries.findAllByOwnerIdOrderByKindAscEntryIdAsc(owner).stream().map(this::view).toList();
    }

    /** Server-side consumers still select the authenticated owner and never scan another account's vault. */
    @Transactional(readOnly = true)
    public JsonNode readPrivateRecord(String owner, String kind, String id) {
        cipher.requireAvailable();
        VaultDataValidator.validateIdentity(kind, id);
        return entries.findByOwnerIdAndKindAndEntryId(owner, kind, id)
                .filter(entry -> !entry.isDeleted()).map(this::view).map(EntryView::data)
                .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "PROACTIVE_NOT_SYNCED",
                        "请先同步伙伴及 AI 连接，再开启主动消息。"));
    }

    @Transactional
    public EntryView upsert(String owner, String kind, String id, UpsertRequest request) {
        cipher.requireAvailable();
        if (request == null || request.version() == null || request.version() < 0) throw VaultDataValidator.invalid();
        JsonNode data = request.data();
        if ("persona".equals(kind) && data != null && data.isObject()) {
            // Older clients may still submit device libraries. Never persist them
            // again; legacy encrypted records remain readable for local migration.
            ObjectNode metadata = data.deepCopy();
            metadata.remove(List.of("mediaLibrary", "mediaPackId", "mediaPackIds"));
            data = metadata;
        }
        VaultDataValidator.validate(kind, id, data);
        lockOwner(owner);
        VaultEntryEntity entry = existing(owner, kind, id, request.version());
        String encrypted = cipher.encrypt(owner, kind, id, entry.getVersion() + 1, data.toString());
        long previousSize = entry.getCiphertext() == null ? 0 : entry.getCiphertext().length();
        if (entries.storedBytes(owner) - previousSize + encrypted.length() > maximumStoredBytes) throw quota();
        entry.update(encrypted, false, Instant.now(clock));
        entries.saveAndFlush(entry);
        return view(entry);
    }

    @Transactional
    public EntryView delete(String owner, String kind, String id, long version) {
        cipher.requireAvailable();
        VaultDataValidator.validateIdentity(kind, id);
        if (version < 0) throw VaultDataValidator.invalid();
        lockOwner(owner);
        VaultEntryEntity entry = existing(owner, kind, id, version);
        entry.update(null, true, Instant.now(clock));
        entries.saveAndFlush(entry);
        return view(entry);
    }

    private VaultEntryEntity existing(String owner, String kind, String id, long expectedVersion) {
        var existing = entries.findByOwnerIdAndKindAndEntryId(owner, kind, id);
        long currentVersion = existing.map(VaultEntryEntity::getVersion).orElse(0L);
        if (currentVersion != expectedVersion || currentVersion == Long.MAX_VALUE) {
            throw new ApiException(HttpStatus.CONFLICT, "VAULT_CONFLICT", "云端资料已更新，请重新同步后重试。");
        }
        if (existing.isEmpty() && entries.countByOwnerId(owner) >= maximumEntries) throw quota();
        return existing.orElseGet(() -> new VaultEntryEntity(owner, kind, id));
    }

    private void lockOwner(String owner) {
        // Serialize first inserts as well as updates, so version checks and quotas are atomic across server instances.
        if (users.findByIdForUpdate(owner).isEmpty()) throw notFound();
    }

    private EntryView view(VaultEntryEntity entry) {
        JsonNode data = null;
        if (!entry.isDeleted()) {
            try {
                data = mapper.readTree(cipher.decrypt(entry.getOwnerId(), entry.getKind(), entry.getEntryId(),
                        entry.getVersion(), entry.getCiphertext()));
            } catch (JsonProcessingException exception) {
                throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "VAULT_UNAVAILABLE", "安全云存储暂不可用，请稍后重试。");
            }
        }
        return new EntryView(entry.getKind(), entry.getEntryId(), entry.getVersion(), entry.isDeleted(), data,
                entry.getUpdatedAt());
    }

    private ApiException quota() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "VAULT_QUOTA", "账号云存储已达到容量限制。");
    }
    private ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "账号不存在。");
    }

    public record UpsertRequest(Long version, JsonNode data) {
        @Override public String toString() { return "UpsertRequest[version=" + version + ", data=[REDACTED]]"; }
    }
    public record EntryView(String kind, String id, long version, boolean deleted, JsonNode data, Instant updatedAt) {
        @Override public String toString() { return "EntryView[kind=" + kind + ", version=" + version + ", data=[REDACTED]]"; }
    }
}
