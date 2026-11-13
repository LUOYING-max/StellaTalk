package com.stellatalk.backend.vault;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.user.UserEntity;
import com.stellatalk.backend.user.UserRepository;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class VaultPersonaCoverTest {
    private static final String PNG = "data:image/png;base64,iVBORw0KGgo=";
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-11-13T03:00:00Z"), ZoneOffset.UTC);
    private final VaultEntryRepository entries = mock(VaultEntryRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final AtomicReference<VaultEntryEntity> stored = new AtomicReference<>();
    private final UsernamePasswordAuthenticationToken signedIn = new UsernamePasswordAuthenticationToken(
            new UserPrincipal("owner-a"), null, List.of());

    private MockMvc freshController() {
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        VaultCipher cipher = new VaultCipher(VaultCipherTest.KEY, new MockEnvironment());
        VaultService service = new VaultService(entries, users, cipher, mapper, CLOCK, 500, 32 * 1024 * 1024);
        return MockMvcBuilders.standaloneSetup(new VaultController(service, mock(AuthRateLimiter.class)))
                .setMessageConverters(new MappingJackson2HttpMessageConverter(mapper)).build();
    }

    @Test void coverAndDefaultResetSurviveEncryptedPutAndFreshControllerRead() throws Exception {
        when(users.findByIdForUpdate("owner-a")).thenReturn(Optional.of(mock(UserEntity.class)));
        when(users.existsById("owner-a")).thenReturn(true);
        when(entries.findByOwnerIdAndKindAndEntryId("owner-a", "persona", "same-id"))
                .thenAnswer(invocation -> Optional.ofNullable(stored.get()));
        when(entries.saveAndFlush(any(VaultEntryEntity.class))).thenAnswer(invocation -> {
            VaultEntryEntity entry = invocation.getArgument(0);
            stored.set(entry);
            return entry;
        });
        when(entries.findAllByOwnerIdOrderByKindAscEntryIdAsc("owner-a"))
                .thenAnswer(invocation -> List.of(stored.get()));
        ObjectMapper mapper = new ObjectMapper();
        ObjectNode persona = VaultServiceTest.persona(mapper).put("cover", PNG);
        ObjectNode request = mapper.createObjectNode().put("version", 0);
        request.set("data", persona);
        freshController().perform(put("/api/v1/me/vault/persona/same-id").principal(signedIn)
                .contentType(MediaType.APPLICATION_JSON).content(request.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.data.cover").value(PNG));
        assertFalse(stored.get().getCiphertext().contains(PNG));
        persona.put("cover", "");
        freshController().perform(get("/api/v1/me/vault").principal(signedIn))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].data.cover").value(PNG));
        request.put("version", 1);
        freshController().perform(put("/api/v1/me/vault/persona/same-id").principal(signedIn)
                .contentType(MediaType.APPLICATION_JSON).content(request.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.data.cover").value(""));
        freshController().perform(get("/api/v1/me/vault").principal(signedIn))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].data.cover").value(""));
        verify(entries, never()).findAll();
        verify(entries, never()).findAllByOwnerIdOrderByKindAscEntryIdAsc("owner-b");
    }

    @Test void oldPersonasAndSupportedStaticBitmapCoversAreAccepted() {
        ObjectMapper mapper = new ObjectMapper();
        ObjectNode persona = VaultServiceTest.persona(mapper);
        assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        for (String cover : List.of("", PNG, "data:image/jpeg;base64,/9j/",
                "data:image/webp;base64," + Base64.getEncoder().encodeToString("RIFF0000WEBP".getBytes(StandardCharsets.US_ASCII)))) {
            persona.put("cover", cover);
            assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        }
    }

    @Test void unsafeAndOversizedCoversAreRejectedWithoutSaving() {
        ObjectMapper mapper = new ObjectMapper();
        for (String cover : List.of("https://example.test/cover.png", "file:///cover.png", "C:\\pics\\cover.png",
                "/tmp/cover.png", "data:image/svg+xml;base64,PHN2Zy8+", "data:image/gif;base64,R0lGODlh",
                "data:image/png;base64,SGVsbG8=", "data:image/png;base64,iVBORw0KGgo", "data:image/jpeg;base64,iVBORw0KGgo=",
                PNG + "\n", "x".repeat(512 * 1024 + 1))) {
            ObjectNode persona = VaultServiceTest.persona(mapper).put("cover", cover);
            assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
        }
        ObjectNode withNull = VaultServiceTest.persona(mapper).putNull("cover");
        assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", withNull));
        verify(entries, never()).saveAndFlush(any());
    }

    @Test void maximumCoverBudgetFitsAFullPersonaInsideTheTwoMiBRequest() {
        byte[] header = {(byte) 255, (byte) 216, (byte) 255};
        int count = ((512 * 1024 - "data:image/jpeg;base64,".length()) / 4) * 3;
        String cover = "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(Arrays.copyOf(header, count));
        ObjectMapper mapper = new ObjectMapper();
        ObjectNode persona = VaultServiceTest.persona(mapper).put("cover", cover)
                .put("avatar", "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(Arrays.copyOf(header, 150_000)))
                .put("systemPrompt", "\u001f".repeat(100_000)).put("memory", "\u001f".repeat(100_000));
        assertDoesNotThrow(() -> VaultDataValidator.validate("persona", "same-id", persona));
        ObjectNode request = mapper.createObjectNode().put("version", Long.MAX_VALUE);
        request.set("data", persona);
        assertTrue(request.toString().getBytes(StandardCharsets.UTF_8).length < 2 * 1024 * 1024);
        persona.put("cover", "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(Arrays.copyOf(header, count + 3)));
        assertThrows(ApiException.class, () -> VaultDataValidator.validate("persona", "same-id", persona));
    }
}
