package com.stellatalk.backend.vault;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.AuthSessionRepository;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.config.CorsProperties;
import com.stellatalk.backend.config.SecurityConfig;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(VaultController.class)
@Import({SecurityConfig.class, VaultControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties = "app.cors.allowed-origins=https://localhost")
class VaultControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean VaultService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean com.stellatalk.backend.admin.AdminAccessService adminAccess;
    private final UsernamePasswordAuthenticationToken signedIn = new UsernamePasswordAuthenticationToken(
            new UserPrincipal("owner-a"), null, List.of());

    @TestConfiguration static class TimeConfiguration {
        @Bean Clock clock() { return Clock.systemUTC(); }
    }

    @Test void authenticationIsRequiredForReadsWritesAndDeletes() throws Exception {
        mvc.perform(get("/api/v1/me/vault")).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/v1/me/vault/persona/id").contentType(MediaType.APPLICATION_JSON)
                .content("{\"version\":0,\"data\":{}}")) .andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/v1/me/vault/persona/id?version=1")).andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test void authenticatedReadUsesPrincipalAndDisablesCaching() throws Exception {
        when(service.list("owner-a")).thenReturn(List.of());
        mvc.perform(get("/api/v1/me/vault?owner=owner-b").with(authentication(signedIn)))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data").isArray());
        verify(service).list("owner-a");
    }

    @Test void mutationCannotInjectAnotherOwnerAndDeleteReturnsVersionedTombstone() throws Exception {
        when(service.upsert(eq("owner-a"), eq("connection"), eq("same-id"), any()))
                .thenReturn(new VaultService.EntryView("connection", "same-id", 1, false, null, Instant.now()));
        mvc.perform(put("/api/v1/me/vault/connection/same-id?owner=owner-b").with(authentication(signedIn))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"version\":0,\"data\":{},\"owner\":\"owner-b\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.version").value(1));
        verify(service).upsert(eq("owner-a"), eq("connection"), eq("same-id"), any());
        when(service.delete("owner-a", "connection", "same-id", 1))
                .thenReturn(new VaultService.EntryView("connection", "same-id", 2, true, null, Instant.now()));
        mvc.perform(delete("/api/v1/me/vault/connection/same-id?version=1&owner=owner-b")
                .with(authentication(signedIn))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.version").value(2)).andExpect(jsonPath("$.data.deleted").value(true));
        verify(service).delete("owner-a", "connection", "same-id", 1);
    }

    @Test void oversizedBodyIsRejectedBeforeControllerBinding() throws Exception {
        mvc.perform(put("/api/v1/me/vault/connection/same-id").with(authentication(signedIn))
                .contentType(MediaType.APPLICATION_JSON).content("x".repeat(2 * 1024 * 1024 + 1)))
                .andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.error.code").value("VAULT_TOO_LARGE"));
        verifyNoInteractions(service);
    }
}
