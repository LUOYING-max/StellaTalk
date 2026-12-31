package com.stellatalk.backend.proactive;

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

@WebMvcTest(ProactiveController.class)
@Import({SecurityConfig.class, ProactiveControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties = "app.cors.allowed-origins=https://localhost")
class ProactiveControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean ProactiveService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean com.stellatalk.backend.admin.AdminAccessService adminAccess;
    private final UsernamePasswordAuthenticationToken signedIn = new UsernamePasswordAuthenticationToken(
            new UserPrincipal("owner-a"), null, List.of());

    @TestConfiguration static class TimeConfiguration {
        @Bean Clock clock() { return Clock.systemUTC(); }
    }

    @Test void allReadsAndMutationsRequireAuthentication() throws Exception {
        mvc.perform(get("/api/v1/me/proactive")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/me/proactive/inbox")).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/v1/me/proactive/chat").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/me/proactive/chat/roll")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/me/proactive/chat/activity").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/me/proactive/inbox/message/read")).andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/v1/me/proactive/chat")).andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test void staticInboxAndListRoutesAreOwnerScopedAndUncached() throws Exception {
        when(service.list("owner-a")).thenReturn(List.of());
        when(service.inbox("owner-a")).thenReturn(List.of());
        mvc.perform(get("/api/v1/me/proactive?owner=owner-b").with(authentication(signedIn)))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data").isArray());
        mvc.perform(get("/api/v1/me/proactive/inbox?owner=owner-b").with(authentication(signedIn)))
                .andExpect(status().isOk()).andExpect(header().string("Pragma", "no-cache"))
                .andExpect(jsonPath("$.data").isArray());
        verify(service).list("owner-a");
        verify(service).inbox("owner-a");
        verifyNoMoreInteractions(service);
    }

    @Test void rollReadAndDeleteCannotSelectAnotherOwner() throws Exception {
        mvc.perform(post("/api/v1/me/proactive/chat/roll?owner=owner-b").with(authentication(signedIn)))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(post("/api/v1/me/proactive/inbox/message/read?owner=owner-b").with(authentication(signedIn)))
                .andExpect(status().isNoContent());
        mvc.perform(delete("/api/v1/me/proactive/chat?owner=owner-b").with(authentication(signedIn)))
                .andExpect(status().isNoContent());
        verify(service).roll("owner-a", "chat");
        verify(service).read("owner-a", "message");
        verify(service).delete("owner-a", "chat");
    }

    @Test void putAndActivityIgnoreCallerOwnerAndUseAuthenticatedPrincipal() throws Exception {
        mvc.perform(put("/api/v1/me/proactive/chat?owner=owner-b").with(authentication(signedIn))
                .contentType(MediaType.APPLICATION_JSON).content("{\"version\":0,\"personaId\":\"persona\"}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/v1/me/proactive/chat/activity?owner=owner-b").with(authentication(signedIn))
                .contentType(MediaType.APPLICATION_JSON).content("{\"lastUserMessageAt\":1,\"busyUntil\":0,\"context\":[]}"))
                .andExpect(status().isOk());
        verify(service).save(eq("owner-a"), eq("chat"), any());
        verify(service).activity(eq("owner-a"), eq("chat"), any());
    }

    @Test void oversizedOrChunkedBodiesAreRejectedBeforeControllerBinding() throws Exception {
        mvc.perform(put("/api/v1/me/proactive/chat").with(authentication(signedIn))
                .contentType(MediaType.APPLICATION_JSON).content("x".repeat(128 * 1024 + 1)))
                .andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.error.code").value("PROACTIVE_TOO_LARGE"));
        mvc.perform(post("/api/v1/me/proactive/chat/activity").with(authentication(signedIn))
                .contentType(MediaType.APPLICATION_JSON).content("x".repeat(128 * 1024 + 1)))
                .andExpect(status().isPayloadTooLarge());
        verifyNoInteractions(service);
    }
}
