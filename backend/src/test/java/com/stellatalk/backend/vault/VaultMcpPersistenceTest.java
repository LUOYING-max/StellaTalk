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
import com.stellatalk.backend.user.UserEntity;
import com.stellatalk.backend.user.UserRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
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

class VaultMcpPersistenceTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-11-13T03:00:00Z"), ZoneOffset.UTC);
    private final VaultEntryRepository entries = mock(VaultEntryRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final AtomicReference<VaultEntryEntity> stored = new AtomicReference<>();
    private final UsernamePasswordAuthenticationToken signedIn = new UsernamePasswordAuthenticationToken(
            new UserPrincipal("owner-a"), null, List.of());

    /** Each read uses a newly created service, cipher and JSON mapper, not the PUT response. */
    private MockMvc freshController() {
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        VaultCipher cipher = new VaultCipher(VaultCipherTest.KEY, new MockEnvironment());
        VaultService service = new VaultService(entries, users, cipher, mapper, CLOCK, 500, 32 * 1024 * 1024);
        return MockMvcBuilders.standaloneSetup(new VaultController(service, mock(AuthRateLimiter.class)))
                .setMessageConverters(new MappingJackson2HttpMessageConverter(mapper)).build();
    }

    @Test void selectedAndRemovedMcpSurvivePutAndFreshGetThroughJsonAndEncryption() throws Exception {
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
        ObjectNode persona = VaultServiceTest.persona(mapper);
        ObjectNode agent = persona.putObject("agent").put("enabled", true).put("maxToolCalls", 3)
                .put("explicitlyDisabled", false);
        agent.putArray("tools").add("read_memory").add("mcp:exa");
        ObjectNode request = mapper.createObjectNode().put("version", 0);
        request.set("data", persona);

        freshController().perform(put("/api/v1/me/vault/persona/same-id").principal(signedIn)
                .contentType(MediaType.APPLICATION_JSON).content(request.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.version").value(1))
                .andExpect(jsonPath("$.data.data.agent.tools[1]").value("mcp:exa"));
        assertNotNull(stored.get());
        assertFalse(stored.get().getCiphertext().contains("mcp:exa"));

        // Changing the original input cannot affect the stored encrypted JSON.
        agent.putArray("tools").add("read_memory");
        freshController().perform(get("/api/v1/me/vault").principal(signedIn))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].version").value(1))
                .andExpect(jsonPath("$.data[0].data.agent.enabled").value(true))
                .andExpect(jsonPath("$.data[0].data.agent.tools.length()").value(2))
                .andExpect(jsonPath("$.data[0].data.agent.tools[1]").value("mcp:exa"));

        request.put("version", 1);
        freshController().perform(put("/api/v1/me/vault/persona/same-id").principal(signedIn)
                .contentType(MediaType.APPLICATION_JSON).content(request.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.version").value(2));
        freshController().perform(get("/api/v1/me/vault").principal(signedIn))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].version").value(2))
                .andExpect(jsonPath("$.data[0].data.agent.tools.length()").value(1))
                .andExpect(jsonPath("$.data[0].data.agent.tools[0]").value("read_memory"));
        verify(entries, times(2)).saveAndFlush(any(VaultEntryEntity.class));
        verify(entries, times(2)).findAllByOwnerIdOrderByKindAscEntryIdAsc("owner-a");
        verify(entries, never()).findAll();
    }
}
