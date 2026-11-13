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

@WebMvcTest(McpMediaController.class)
@Import({SecurityConfig.class,McpMediaControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties="app.cors.allowed-origins=https://localhost")
class McpMediaControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean McpMediaService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean com.stellatalk.backend.admin.AdminAccessService adminAccess;
    @TestConfiguration static class TimeConfiguration{@Bean Clock clock(){return Clock.systemUTC();}}
    @Test void requiresAuthenticationBeforeFetchingAnyMedia()throws Exception{
        mvc.perform(post("/api/v1/me/agent/mcp/media").contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"https://images.example/x.png\"}"))
                .andExpect(status().isUnauthorized());verifyNoInteractions(service);
    }
    @Test void authenticatedBoundedFetchHasNoCacheAndReturnsTheExpectedAttachmentContract()throws Exception{
        when(service.fetch(any())).thenReturn(new McpMediaService.Result("image/png","actual-base64"));
        var auth=new UsernamePasswordAuthenticationToken(new UserPrincipal("owner-a"),null,List.of());
        mvc.perform(post("/api/v1/me/agent/mcp/media").with(authentication(auth)).contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"https://images.example/x.png\"}"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store")).andExpect(header().string("Pragma","no-cache"))
                .andExpect(jsonPath("$.data.mimeType").value("image/png")).andExpect(jsonPath("$.data.data").value("actual-base64"));
        verify(limiter).check(any(),eq("mcp-media"),eq(20),eq(java.time.Duration.ofMinutes(1)));verify(service).fetch(any());
    }
}
