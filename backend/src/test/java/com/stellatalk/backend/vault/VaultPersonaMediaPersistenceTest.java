package com.stellatalk.backend.vault;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiExceptionHandler;
import com.stellatalk.backend.user.UserEntity;
import com.stellatalk.backend.user.UserRepository;
import java.time.Clock;
import java.util.List;
import java.util.Optional;
import java.time.Instant;

import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class VaultPersonaMediaPersistenceTest {
    private static final String PNG = "data:image/png;base64,iVBORw0KGgo=";
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final VaultEntryRepository entries = mock(VaultEntryRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final AtomicReference<VaultEntryEntity> stored = new AtomicReference<>();
    private final UsernamePasswordAuthenticationToken signedIn = new UsernamePasswordAuthenticationToken(
            new UserPrincipal("owner-a"), null, List.of());

    private MockMvc freshController() {
        VaultService service = new VaultService(entries, users, new VaultCipher(VaultCipherTest.KEY, new MockEnvironment()),
                mapper, Clock.systemUTC(), 500, 128L * 1024 * 1024);
        return MockMvcBuilders.standaloneSetup(new VaultController(service, mock(AuthRateLimiter.class)))
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new VaultRequestLimitFilter(VaultRequestLimitFilter.MAX_PERSONA_REQUEST_BYTES, mapper))
                .setMessageConverters(new MappingJackson2HttpMessageConverter(mapper)).build();
    }

    @Test void authenticatedApiDiscardsDeviceLibrariesAndBindingsFromOlderClients() throws Exception {
        when(users.findByIdForUpdate("owner-a")).thenReturn(Optional.of(mock(UserEntity.class)));
        when(users.existsById("owner-a")).thenReturn(true);
        when(entries.findByOwnerIdAndKindAndEntryId("owner-a", "persona", "same-id"))
                .thenAnswer(invocation -> Optional.ofNullable(stored.get()));
        when(entries.saveAndFlush(any(VaultEntryEntity.class))).thenAnswer(invocation -> {
            VaultEntryEntity entry = invocation.getArgument(0); stored.set(entry); return entry;
        });
        when(entries.findAllByOwnerIdOrderByKindAscEntryIdAsc("owner-a"))
                .thenAnswer(invocation -> List.of(stored.get()));
        var persona = VaultServiceTest.persona(mapper);
        var library = persona.putArray("mediaLibrary");
        for (int n = 0; n < 400; n++) library.addObject().put("id", "media-" + n)
                .put("name", "图片" + n).put("kind", n % 2 == 0 ? "image" : "sticker").put("url", PNG).put("createdAt", 1);
        persona.put("mediaPackId", "character-neon-chime");
        persona.putObject("mediaPackIds").put("image", "character-dusk-star");
        var request = mapper.createObjectNode().put("version", 0);
        request.set("data", persona);
        freshController().perform(put("/api/v1/me/vault/persona/same-id").principal(signedIn)
                .contentType(MediaType.APPLICATION_JSON).content(request.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.data.mediaLibrary").doesNotExist())
                .andExpect(jsonPath("$.data.data.mediaPackId").doesNotExist())
                .andExpect(jsonPath("$.data.data.mediaPackIds").doesNotExist());
        String ciphertext = stored.get().getCiphertext();
        assertFalse(ciphertext.contains("data:image"));
        freshController().perform(get("/api/v1/me/vault").principal(signedIn))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].data.mediaLibrary").doesNotExist());
        var cipher = new VaultCipher(VaultCipherTest.KEY, new MockEnvironment());
        String plaintext = cipher.decrypt("owner-a", "persona", "same-id", 1, ciphertext);
        assertFalse(plaintext.contains("data:image"));
        assertFalse(plaintext.contains("mediaLibrary"));
        assertFalse(plaintext.contains("mediaPackId"));
        assertEquals(400, persona.path("mediaLibrary").size(), "Do not mutate local caller input");
        verify(entries, times(1)).saveAndFlush(any());
        verify(entries, never()).findAllByOwnerIdOrderByKindAscEntryIdAsc("owner-b");
    }

    @Test void legacyMediaRemainsReadableUntilVersionedLocalMigration() {
        when(users.findByIdForUpdate("owner-a")).thenReturn(Optional.of(mock(UserEntity.class)));
        when(users.existsById("owner-a")).thenReturn(true);
        when(entries.findByOwnerIdAndKindAndEntryId("owner-a", "persona", "same-id"))
                .thenAnswer(invocation -> Optional.ofNullable(stored.get()));
        when(entries.findAllByOwnerIdOrderByKindAscEntryIdAsc("owner-a"))
                .thenAnswer(invocation -> List.of(stored.get()));
        when(entries.saveAndFlush(any(VaultEntryEntity.class))).thenAnswer(invocation -> {
            VaultEntryEntity entry = invocation.getArgument(0); stored.set(entry); return entry;
        });
        var persona = VaultServiceTest.persona(mapper);
        persona.putArray("mediaLibrary").addObject().put("id", "legacy").put("name", "old image")
                .put("kind", "image").put("url", PNG).put("createdAt", 1);
        var cipher = new VaultCipher(VaultCipherTest.KEY, new MockEnvironment());
        var legacy = new VaultEntryEntity("owner-a", "persona", "same-id");
        legacy.update(cipher.encrypt("owner-a", "persona", "same-id", 1, persona.toString()), false, Instant.now());
        stored.set(legacy);
        VaultService service = new VaultService(entries, users, cipher, mapper, Clock.systemUTC(), 500, 128L * 1024 * 1024);
        assertEquals(PNG, service.list("owner-a").getFirst().data().path("mediaLibrary").get(0).path("url").asText());
        assertEquals(1, stored.get().getVersion());
        var metadata = persona.deepCopy();
        metadata.remove("mediaLibrary");
        var migrated = service.upsert("owner-a", "persona", "same-id", new VaultService.UpsertRequest(1L, metadata));
        assertEquals(2, migrated.version());
        assertFalse(migrated.data().has("mediaLibrary"));
        assertFalse(service.list("owner-a").getFirst().data().has("mediaLibrary"));
        assertFalse(cipher.decrypt("owner-a", "persona", "same-id", 2, stored.get().getCiphertext()).contains("data:image"));
    }
}
