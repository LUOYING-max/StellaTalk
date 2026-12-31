package com.stellatalk.backend.agent;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.AuthSessionRepository;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiException;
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
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(WebpageController.class)
@Import({SecurityConfig.class, WebpageControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties = "app.cors.allowed-origins=https://localhost")
class WebpageControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean WebpageService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean com.stellatalk.backend.admin.AdminAccessService adminAccess;
    final UsernamePasswordAuthenticationToken signedIn = new UsernamePasswordAuthenticationToken(new UserPrincipal("owner-a"), null, List.of());
    @TestConfiguration static class TimeConfiguration { @Bean Clock clock() { return Clock.systemUTC(); } }

    @Test void authenticationIsRequiredBeforeAnyPageRead() throws Exception {
        mvc.perform(post("/api/v1/me/agent/webpage").contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"https://articles.example/a\"}"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test void principalOwnsQuotaAndResponseContainsRealExtractedTextWithoutCaching() throws Exception {
        when(service.read("owner-a", "https://articles.example/a")).thenReturn(new WebpageService.Result("https://articles.example/a", "文章标题", "实际正文", false));
        mvc.perform(post("/api/v1/me/agent/webpage?owner=owner-b").with(authentication(signedIn))
                .contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"https://articles.example/a\"}"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data.title").value("文章标题")).andExpect(jsonPath("$.data.content").value("实际正文"))
                .andExpect(jsonPath("$.data.url").value("https://articles.example/a")).andExpect(jsonPath("$.data.truncated").value(false));
        verify(service).read("owner-a", "https://articles.example/a"); verifyNoMoreInteractions(service);
    }

    @Test void missingOrOversizedUrlsAndChunkedBodiesNeverReachReader() throws Exception {
        for (String body : List.of("{}", "{\"url\":\"\"}", "{\"url\":\"" + "x".repeat(2049) + "\"}"))
            mvc.perform(post("/api/v1/me/agent/webpage").with(authentication(signedIn)).contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest());
        mvc.perform(post("/api/v1/me/agent/webpage").with(authentication(signedIn)).header("Transfer-Encoding", "chunked")
                .contentType(MediaType.APPLICATION_JSON).content("x".repeat(8193)))
                .andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.error.code").value("WEBPAGE_TOO_LARGE"));
        verifyNoInteractions(service);
    }

    @Test void upstreamFailureRemainsAnExplicitFailure() throws Exception {
        when(service.read(anyString(), anyString())).thenThrow(new ApiException(HttpStatus.BAD_GATEWAY, "WEBPAGE_ACCESS_DENIED", "网页需要登录。"));
        mvc.perform(post("/api/v1/me/agent/webpage").with(authentication(signedIn)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"url\":\"https://articles.example/a\"}"))
                .andExpect(status().isBadGateway()).andExpect(jsonPath("$.error.code").value("WEBPAGE_ACCESS_DENIED"))
                .andExpect(jsonPath("$.data").doesNotExist());
    }
}
