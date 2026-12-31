package com.stellatalk.backend.feedback;

import static com.stellatalk.backend.feedback.FeedbackModels.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.stellatalk.backend.admin.AdminAccessService;
import com.stellatalk.backend.admin.AdminGrantService;
import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.AuthSessionRepository;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.config.CorsProperties;
import com.stellatalk.backend.config.SecurityConfig;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@WebMvcTest({FeedbackController.class, AdminFeedbackController.class})
@Import({SecurityConfig.class, FeedbackControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties = "app.cors.allowed-origins=https://localhost")
class FeedbackControllerTest {
    private static final String ID = "34d33eb5-0ba8-4c63-8678-07998ca7a72e";
    private static final String KEY = "test-feedback-admin-key";
    private static final String BEARER = "Bearer " + "feedback-session-".repeat(5);
    private static final String BODY = "{\"clientRequestId\":\"44d33eb5-0ba8-4c63-8678-07998ca7a72e\",\"body\":\"建议\"}";
    @Autowired MockMvc mvc;
    @Autowired AdminGrantService grants;
    @MockitoBean FeedbackService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean AdminAccessService access;

    @TestConfiguration static class TimeConfiguration {
        @Bean Clock clock() { return Clock.systemUTC(); }
    }

    @BeforeEach void configureAdministrator() {
        when(access.accessFor("admin-a")).thenReturn(new AdminAccessService.Access("admin",
                new BCryptPasswordEncoder(4).encode(KEY), "test-version"));
    }

    @Test void anonymousUsersCannotAccessAnyFeedbackRoute() throws Exception {
        for (String path : List.of("/api/v1/me/feedback", "/api/v1/me/feedback/" + ID,
                "/api/v1/admin/feedback", "/api/v1/admin/feedback/" + ID))
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
        for (String path : List.of("/api/v1/me/feedback", "/api/v1/me/feedback/" + ID + "/messages",
                "/api/v1/me/feedback/" + ID + "/read", "/api/v1/admin/feedback/" + ID + "/messages"))
            mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test void membershipWithoutAnUnlockedGrantDoesNotAllowAdminFeedbackAccess() throws Exception {
        for (String actor : List.of("user-a", "admin-a")) {
            for (String path : List.of("/api/v1/admin/feedback", "/api/v1/admin/feedback/" + ID))
                mvc.perform(get(path).with(account(actor)).header("Authorization", BEARER)).andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/admin/feedback/" + ID + "/messages").with(account(actor))
                    .header("Authorization", BEARER).contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andExpect(status().isForbidden());
        }
        verifyNoInteractions(service);
    }

    @Test void userEndpointsTakeIdentityOnlyFromAuthenticationAndDoNotCachePrivateMessages() throws Exception {
        when(service.list("user-a", 0, 20)).thenReturn(new FeedbackPage(List.of(), 0, 0, 20, 0, 2));
        mvc.perform(get("/api/v1/me/feedback?userId=someone-else").with(account("user-a")))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data.unreadCount").value(2));
        mvc.perform(post("/api/v1/me/feedback?userId=someone-else").with(account("user-a"))
                .contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isCreated());
        mvc.perform(get("/api/v1/me/feedback/" + ID + "?page=1&size=5").with(account("user-a"))).andExpect(status().isOk());
        mvc.perform(post("/api/v1/me/feedback/" + ID + "/messages").with(account("user-a"))
                .contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isOk());
        mvc.perform(post("/api/v1/me/feedback/" + ID + "/read?userId=someone-else").with(account("user-a"))
                .contentType(MediaType.APPLICATION_JSON).content("{\"throughSequence\":2}"))
                .andExpect(status().isNoContent()).andExpect(header().string("Cache-Control", "no-store"));
        verify(service).list("user-a", 0, 20);
        verify(service).create(eq("user-a"), any(MessageRequest.class));
        verify(service).get("user-a", ID, 1, 5);
        verify(service).message(eq("user-a"), eq(ID), any(MessageRequest.class));
        verify(service).read("user-a", ID, new ReadRequest(2L));
    }

    @Test void unlockedAdminCanListReadAndReplyAndCannotSpoofAnotherActor() throws Exception {
        when(service.adminMessage(eq("admin-a"), eq(ID), any(MessageRequest.class)))
                .thenReturn(new FeedbackMessage(ID, 2, "admin", "建议", Instant.parse("2026-11-14T02:00:00Z")));
        mvc.perform(get("/api/v1/admin/feedback").with(administrator())).andExpect(status().isOk());
        mvc.perform(get("/api/v1/admin/feedback/" + ID).with(administrator())).andExpect(status().isOk());
        mvc.perform(post("/api/v1/admin/feedback/" + ID + "/messages?userId=other").with(administrator())
                .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data.senderRole").value("admin"));
        verify(service).adminList("admin-a", 0, 20);
        verify(service).adminGet("admin-a", ID, 0, 50);
        verify(service).adminMessage(eq("admin-a"), eq(ID), any(MessageRequest.class));
    }

    @Test void malformedPaginationReturnsAConsistentValidationResponse() throws Exception {
        mvc.perform(get("/api/v1/me/feedback?page=oops").with(account("user-a")))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("VALIDATION"));
        mvc.perform(get("/api/v1/admin/feedback?size=999999999999999").with(administrator()))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("VALIDATION"));
        verifyNoInteractions(service);
    }

    private RequestPostProcessor account(String id) {
        return authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal(id), null, List.of()));
    }
    private RequestPostProcessor administrator() {
        String grant = grants.unlock("admin-a", BEARER, KEY).grantToken();
        return request -> {
            request.addHeader("Authorization", BEARER);
            request.addHeader("X-Admin-Grant", grant);
            return account("admin-a").postProcessRequest(request);
        };
    }
}
