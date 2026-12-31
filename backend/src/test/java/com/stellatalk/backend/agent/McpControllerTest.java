package com.stellatalk.backend.agent;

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

@WebMvcTest(McpController.class)
@Import({SecurityConfig.class, McpControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties = "app.cors.allowed-origins=https://localhost")
class McpControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean McpService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean com.stellatalk.backend.admin.AdminAccessService adminAccess;
    private final UsernamePasswordAuthenticationToken signedIn = new UsernamePasswordAuthenticationToken(new UserPrincipal("owner-a"), null, List.of());

    @TestConfiguration static class TimeConfiguration {
        @Bean Clock clock() { return Clock.systemUTC(); }
    }

    @Test void allRoutesRequireAuthentication() throws Exception {
        mvc.perform(get("/api/v1/me/agent/mcp/servers")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/me/agent/mcp/tools")).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/v1/me/agent/mcp/servers/search").contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/me/agent/mcp/servers/search/test")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/me/agent/mcp/call").contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/v1/me/agent/mcp/servers/search")).andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test void listAndTestAreOwnerScopedUncachedAndNeverExposeTokens() throws Exception {
        when(service.servers("owner-a")).thenReturn(List.of(new McpModels.ServerView("search", "搜索", "https://tools.example/mcp", true, true, 1, 2)));
        when(service.test("owner-a", "search")).thenReturn(List.of());
        mvc.perform(get("/api/v1/me/agent/mcp/servers?owner=owner-b").with(authentication(signedIn)))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data[0].hasToken").value(true)).andExpect(jsonPath("$.data[0].token").doesNotExist());
        mvc.perform(post("/api/v1/me/agent/mcp/servers/search/test?owner=owner-b").with(authentication(signedIn)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isArray());
        verify(service).servers("owner-a");
        verify(service).test("owner-a", "search");
        verifyNoMoreInteractions(service);
    }

    @Test void mutationsUsePrincipalAndOversizedChunkedBodiesNeverReachService() throws Exception {
        mvc.perform(put("/api/v1/me/agent/mcp/servers/search?owner=owner-b").with(authentication(signedIn))
                .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"搜索\",\"url\":\"https://tools.example/mcp\",\"enabled\":true,\"token\":\"private\"}"))
                .andExpect(status().isOk());
        verify(service).save(eq("owner-a"), eq("search"), any());
        mvc.perform(delete("/api/v1/me/agent/mcp/servers/search?owner=owner-b").with(authentication(signedIn))).andExpect(status().isNoContent());
        verify(service).delete("owner-a", "search");
        mvc.perform(post("/api/v1/me/agent/mcp/call").with(authentication(signedIn)).header("Transfer-Encoding", "chunked")
                .contentType(MediaType.APPLICATION_JSON).content("x".repeat(96 * 1024 + 1)))
                .andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.error.code").value("MCP_TOO_LARGE"));
        verify(service, never()).call(any(), any());
    }
}
