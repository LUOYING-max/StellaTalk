package com.stellatalk.backend.vault;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.user.UserEntity;
import com.stellatalk.backend.user.UserRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.env.MockEnvironment;

@ExtendWith(MockitoExtension.class)
class VaultServiceTest {
    private static final Instant NOW = Instant.parse("2026-11-04T12:00:00Z");
    @Mock VaultEntryRepository entries;
    @Mock UserRepository users;
    private final ObjectMapper mapper = new ObjectMapper();
    private VaultCipher cipher;
    private VaultService service;

    @BeforeEach void setUp() {
        cipher = new VaultCipher(VaultCipherTest.KEY, new MockEnvironment());
        service = new VaultService(entries, users, cipher, mapper, Clock.fixed(NOW, ZoneOffset.UTC), 500, 32 * 1024 * 1024);
    }
    private void owner() { when(users.findByIdForUpdate("owner-a")).thenReturn(Optional.of(mock(UserEntity.class))); }
    static ObjectNode connection(ObjectMapper mapper) {
        ObjectNode node = mapper.createObjectNode();
        node.put("id", "same-id").put("providerType", "openai").put("displayName", "模型连接")
                .put("baseUrl", "https://api.example.com/v1").put("defaultModel", "test-model")
                .put("enabled", true).put("requestTimeoutMs", 30000).put("maxRetries", 2)
                .put("createdAt", 1).put("updatedAt", 2).put("apiKey", "test-key-private");
        return node;
    }
    static ObjectNode persona(ObjectMapper mapper) {
        return mapper.createObjectNode().put("id", "same-id").put("name", "伙伴").put("avatar", "星")
                .put("description", "介绍").put("systemPrompt", "私密性格").put("memory", "私密记忆")
                .put("connectionId", "same-id").put("model", "test-model").put("temperature", 1)
                .put("maxOutputTokens", 4096).put("memoryEnabled", true).put("createdAt", 1).put("updatedAt", 2);
    }

    @Test void storesOnlyCiphertextScopedToAuthenticatedOwnerAndReturnsRestorableData() {
        owner();
        ObjectNode data = connection(mapper);
        var view = service.upsert("owner-a", "connection", "same-id", new VaultService.UpsertRequest(0L, data));
        assertEquals(1, view.version());
        assertEquals(data, view.data());
        ArgumentCaptor<VaultEntryEntity> saved = ArgumentCaptor.forClass(VaultEntryEntity.class);
        verify(entries).saveAndFlush(saved.capture());
        assertEquals("owner-a", saved.getValue().getOwnerId());
        assertFalse(saved.getValue().getCiphertext().contains("test-key-private"));
        assertEquals(data.toString(), cipher.decrypt("owner-a", "connection", "same-id", 1, saved.getValue().getCiphertext()));
        assertFalse(view.toString().contains("test-key-private"));
        assertFalse(new VaultService.UpsertRequest(0L, data).toString().contains("test-key-private"));
    }

    @Test void listingNeverFallsBackToAnotherOwnersRows() {
        VaultEntryEntity entry = new VaultEntryEntity("owner-a", "persona", "same-id");
        entry.update(cipher.encrypt("owner-a", "persona", "same-id", 1, persona(mapper).toString()), false, NOW);
        when(users.existsById("owner-a")).thenReturn(true);
        when(entries.findAllByOwnerIdOrderByKindAscEntryIdAsc("owner-a")).thenReturn(List.of(entry));
        assertEquals("私密记忆", service.list("owner-a").getFirst().data().path("memory").textValue());
        verify(entries, never()).findAll();
        verify(entries, never()).findAllByOwnerIdOrderByKindAscEntryIdAsc("owner-b");
    }

    @Test void rejectsStaleUpdatesWithoutChangingCiphertext() {
        owner();
        VaultEntryEntity entry = new VaultEntryEntity("owner-a", "connection", "same-id");
        entry.update("existing-ciphertext", false, NOW);
        when(entries.findByOwnerIdAndKindAndEntryId("owner-a", "connection", "same-id")).thenReturn(Optional.of(entry));
        ApiException error = assertThrows(ApiException.class, () -> service.upsert("owner-a", "connection", "same-id",
                new VaultService.UpsertRequest(0L, connection(mapper))));
        assertEquals("VAULT_CONFLICT", error.getCode());
        assertEquals("existing-ciphertext", entry.getCiphertext());
        verify(entries, never()).saveAndFlush(any());
    }

    @Test void deletionRemovesCiphertextAndTombstonePreventsStaleResurrection() {
        owner();
        VaultEntryEntity entry = new VaultEntryEntity("owner-a", "persona", "same-id");
        entry.update("existing-ciphertext", false, NOW);
        when(entries.findByOwnerIdAndKindAndEntryId("owner-a", "persona", "same-id")).thenReturn(Optional.of(entry));
        var deleted = service.delete("owner-a", "persona", "same-id", 1);
        assertEquals(2, deleted.version());
        assertTrue(deleted.deleted());
        assertNull(deleted.data());
        assertNull(entry.getCiphertext());
        ApiException error = assertThrows(ApiException.class, () -> service.upsert("owner-a", "persona", "same-id",
                new VaultService.UpsertRequest(1L, persona(mapper))));
        assertEquals("VAULT_CONFLICT", error.getCode());
        assertTrue(entry.isDeleted());
    }

    @Test void quotasAreCheckedWhileHoldingOwnerLock() {
        owner();
        when(entries.countByOwnerId("owner-a")).thenReturn(500L);
        assertEquals("VAULT_QUOTA", assertThrows(ApiException.class, () -> service.upsert("owner-a", "persona",
                "same-id", new VaultService.UpsertRequest(0L, persona(mapper)))).getCode());
        verify(entries, never()).saveAndFlush(any());
        when(entries.countByOwnerId("owner-a")).thenReturn(0L);
        when(entries.storedBytes("owner-a")).thenReturn(32L * 1024 * 1024);
        assertEquals("VAULT_QUOTA", assertThrows(ApiException.class, () -> service.upsert("owner-a", "persona",
                "same-id", new VaultService.UpsertRequest(0L, persona(mapper)))).getCode());
        verify(users, times(2)).findByIdForUpdate("owner-a");
    }

    @Test void validationRejectsSecretReferencesUnknownFieldsAndOversizedMemoriesWithoutEchoingValues() {
        ObjectNode data = connection(mapper);
        data.put("apiKeyRef", "private-reference");
        ApiException error = assertThrows(ApiException.class, () -> service.upsert("owner-a", "connection", "same-id",
                new VaultService.UpsertRequest(0L, data)));
        assertFalse(error.getMessage().contains("private-reference"));
        ObjectNode memory = persona(mapper).put("memory", "a".repeat(100001));
        assertThrows(ApiException.class, () -> service.upsert("owner-a", "persona", "same-id",
                new VaultService.UpsertRequest(0L, memory)));
        assertThrows(ApiException.class, () -> service.upsert("owner-a", "connection", "../other",
                new VaultService.UpsertRequest(0L, connection(mapper))));
        verifyNoInteractions(entries, users);
    }

    @Test void rejectsUnsafeProviderUrlsAndAvatarContent() {
        for (String url : List.of("http://api.example.com", "https://user:pass@example.com", "https://example.com?key=secret")) {
            assertThrows(ApiException.class, () -> VaultDataValidator.validate("connection", "same-id",
                    connection(mapper).put("baseUrl", url)));
        }
        assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id",
                persona(mapper).put("avatar", "https://example.com/avatar.svg")));
        assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id",
                persona(mapper).put("memoryEnabled", "false")));
    }

    @Test void rejectsLineBreaksInProviderKeysAndAllowsSupplementaryIds() {
        for (String key : List.of("header\rInjection", "header\nInjection")) {
            assertThrows(ApiException.class, () -> VaultDataValidator.validate("connection", "same-id",
                    connection(mapper).put("apiKey", key)));
        }
        assertDoesNotThrow(() -> VaultDataValidator.validate("connection", "😀".repeat(200),
                connection(mapper).put("id", "😀".repeat(200))));
    }
}
