package com.stellatalk.backend.admin;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.never;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.stellatalk.backend.activity.UserActivityController;
import com.stellatalk.backend.auth.AuthSessionRepository;
import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.config.CorsProperties;
import com.stellatalk.backend.config.SecurityConfig;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.http.MediaType;

@WebMvcTest({AdminController.class, UserActivityController.class})
@Import({SecurityConfig.class, AdminControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties = {"app.activity.enabled=true", "app.cors.allowed-origins=https://localhost", "app.admin.user-ids=allowed-admin"})
class AdminControllerTest {
    private static final String ADMIN_KEY = "administrator-access-test-key";
    private static final String BEARER = "Bearer " + "session-a-".repeat(6);
    @Autowired MockMvc mvc;
    @Autowired AdminGrantService grants;
    @MockitoBean AdminService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean AdminAccessService access;
    @MockitoBean AdminDeviceSessionService devices;

    @BeforeEach void administratorAccess() {
        when(access.accessFor("allowed-admin")).thenReturn(new AdminAccessService.Access("super_admin",
                new BCryptPasswordEncoder(4).encode(ADMIN_KEY), "super-version"));
        when(access.isSuperAdministrator("allowed-admin")).thenReturn(true);
    }

    @DynamicPropertySource static void keyProperty(DynamicPropertyRegistry registry) {
        String hash = new BCryptPasswordEncoder(4).encode(ADMIN_KEY);
        registry.add("app.admin.access-key-hash", () -> hash);
    }

    @TestConfiguration static class TimeConfiguration {
        @Bean Clock clock() { return Clock.systemUTC(); }
    }

    private UsernamePasswordAuthenticationToken account(String id) {
        return new UsernamePasswordAuthenticationToken(new UserPrincipal(id), null, List.of());
    }

    private RequestPostProcessor unlockedAdministrator() {
        String grant = grants.unlock("allowed-admin", BEARER, ADMIN_KEY).grantToken();
        return request -> {
            request.addHeader("Authorization", BEARER);
            request.addHeader("X-Admin-Grant", grant);
            return authentication(account("allowed-admin")).postProcessRequest(request);
        };
    }

    @Test void anonymousRequestsCannotReadAnyAdministratorData() throws Exception {
        for (String path : List.of("/me", "/overview", "/users"))
            mvc.perform(get("/api/v1/admin" + path)).andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test void ordinaryUsersCannotChooseAnotherAccountOrClaimAnAdministratorRole() throws Exception {
        var forgedRole = new UsernamePasswordAuthenticationToken(new UserPrincipal("ordinary-user"), null,
                List.of(new SimpleGrantedAuthority("ROLE_SUPER_ADMIN")));
        for (String path : List.of("/me", "/overview", "/users"))
            mvc.perform(get("/api/v1/admin" + path + "?userId=allowed-admin&role=super_admin")
                    .with(authentication(forgedRole))).andExpect(status().isForbidden());
        verifyNoInteractions(service);
    }

    @Test void configuredAdministratorIdentityComesFromTheVerifiedSession() throws Exception {
        when(service.me("allowed-admin")).thenReturn(
                new AdminService.Administrator("allowed-admin", "manager", "管理员", "super_admin"));
        mvc.perform(get("/api/v1/admin/me?userId=another-account").with(unlockedAdministrator()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value("allowed-admin"))
                .andExpect(jsonPath("$.data.role").value("super_admin"))
                .andExpect(jsonPath("$.data.passwordHash").doesNotExist());
        verify(service).me("allowed-admin");
    }

    @Test void overviewUsesTheRequestedRangeAndReturnsAnEnvelope() throws Exception {
        Instant now = Instant.parse("2026-11-11T03:00:00Z");
        when(service.overview(30)).thenReturn(new AdminService.Overview(now, "Asia/Shanghai", 12, 2, 3, 6, 8,
                10, 2, 4, List.of(new AdminService.DailyMetric("2026-11-11", 2, 3)),
                new AdminService.RuntimeStatus("running", "1.0", now, 0)));
        mvc.perform(get("/api/v1/admin/overview?days=30").with(unlockedAdministrator()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalUsers").value(12))
                .andExpect(jsonPath("$.data.activeUsersToday").value(3))
                .andExpect(jsonPath("$.data.series[0].date").value("2026-11-11"));
    }

    @Test void usersForwardSearchAndPagingWithoutPrivateAccountFields() throws Exception {
        when(service.users("查找", "verified", 1, 20)).thenReturn(new AdminService.UserPage(List.of(
                new AdminService.AdminUser("id", "person", "用户", "person@example.test", true,
                        Instant.parse("2026-11-01T00:00:00Z"), null, "user")), 21, 1, 20, 2));
        mvc.perform(get("/api/v1/admin/users?q=查找&verification=verified&page=1&size=20")
                .with(unlockedAdministrator()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.total").value(21))
                .andExpect(jsonPath("$.data.items[0].role").value("user"))
                .andExpect(jsonPath("$.data.items[0].emailVerified").value(true))
                .andExpect(jsonPath("$.data.items[0].passwordHash").doesNotExist())
                .andExpect(jsonPath("$.data.items[0].accessToken").doesNotExist());
        verify(service).users("查找", "verified", 1, 20);
    }

    @Test void malformedNumericParametersReturnValidationInsteadOfAnInternalError() throws Exception {
        for (String path : List.of("/overview?days=wrong", "/users?page=wrong", "/users?size=99999999999999999"))
            mvc.perform(get("/api/v1/admin" + path).with(unlockedAdministrator()))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("VALIDATION"));
        verifyNoInteractions(service);
    }

    @Test void heartbeatRequiresAnAccountAndDoesNotReturnAccountDetails() throws Exception {
        mvc.perform(post("/api/v1/me/activity")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/me/activity").with(authentication(account("ordinary-user"))))
                .andExpect(status().isNoContent());
    }

    @Test void anAllowedAccountStillNeedsASeparateGrantForEveryDataEndpoint() throws Exception {
        for (String path : List.of("/me", "/overview", "/users")) {
            mvc.perform(get("/api/v1/admin" + path).with(authentication(account("allowed-admin")))
                    .header("Authorization", BEARER)).andExpect(status().isForbidden());
            mvc.perform(get("/api/v1/admin" + path).with(authentication(account("allowed-admin")))
                    .header("Authorization", BEARER).header("X-Admin-Grant", "a".repeat(43)))
                    .andExpect(status().isForbidden());
        }
        verifyNoInteractions(service);
    }

    @Test void unlockChecksTheIndependentKeyAndRateLimitBeforeReturningAShortLivedGrant() throws Exception {
        when(service.me("allowed-admin")).thenReturn(
                new AdminService.Administrator("allowed-admin", "manager", "管理员", "super_admin"));
        mvc.perform(post("/api/v1/admin/unlock").with(authentication(account("allowed-admin")))
                .header("Authorization", BEARER).contentType(MediaType.APPLICATION_JSON)
                .content("{\"key\":\"" + ADMIN_KEY + "\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.grantToken").isString())
                .andExpect(jsonPath("$.data.expiresAt").isString())
                .andExpect(jsonPath("$.data.administrator.id").value("allowed-admin"))
                .andExpect(jsonPath("$.data.accessToken").doesNotExist())
                .andExpect(jsonPath("$.data.refreshToken").doesNotExist());
        verify(limiter).check(any(), eq("admin-unlock"), eq(5), eq(java.time.Duration.ofMinutes(15)));
    }

    @Test void anonymousOrdinaryAndIncorrectKeyUnlocksAreRejected() throws Exception {
        mvc.perform(post("/api/v1/admin/unlock").contentType(MediaType.APPLICATION_JSON)
                .content("{\"key\":\"" + ADMIN_KEY + "\"}")) .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/admin/unlock").with(authentication(account("ordinary-user")))
                .header("Authorization", BEARER).contentType(MediaType.APPLICATION_JSON)
                .content("{\"key\":\"" + ADMIN_KEY + "\"}")) .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/admin/unlock").with(authentication(account("allowed-admin")))
                .header("Authorization", BEARER).contentType(MediaType.APPLICATION_JSON)
                .content("{\"key\":\"incorrect-independent-key\"}")) .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error.code").value("ADMIN_KEY_INVALID"));
        verifyNoInteractions(service);
    }

    @Test void lockRevokesOnlyTheAdministratorGrantAndKeepsTheChatSessionUsable() throws Exception {
        String grant = grants.unlock("allowed-admin", BEARER, ADMIN_KEY).grantToken();
        mvc.perform(post("/api/v1/admin/lock").with(authentication(account("allowed-admin")))
                .header("Authorization", BEARER).header("X-Admin-Grant", grant))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/admin/overview").with(authentication(account("allowed-admin")))
                .header("Authorization", BEARER).header("X-Admin-Grant", grant))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/me/activity").with(authentication(account("allowed-admin")))
                .header("Authorization", BEARER)).andExpect(status().isNoContent());
        verify(sessions, never()).revokeAllForUser(any(), any());
        verify(sessions, never()).save(any());
        verifyNoInteractions(service);
    }

    @Test void corsPreflightAllowsTheSeparateGrantHeader() throws Exception {
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options("/api/v1/admin/overview")
                .header("Origin", "https://localhost")
                .header("Access-Control-Request-Method", "GET")
                .header("Access-Control-Request-Headers", "authorization,x-admin-grant"))
                .andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header()
                        .string("Access-Control-Allow-Headers", org.hamcrest.Matchers.containsString("x-admin-grant")));
    }

    @Test void delegatedAdministratorMayReadButCannotGrantOrRevokeEvenWithAValidGrantAndForgedRole() throws Exception {
        when(access.accessFor("delegated-admin")).thenReturn(new AdminAccessService.Access("admin",
                new BCryptPasswordEncoder(4).encode(ADMIN_KEY), "delegated-version"));
        String grant = grants.unlock("delegated-admin", BEARER, ADMIN_KEY).grantToken();
        var principal = new UsernamePasswordAuthenticationToken(new UserPrincipal("delegated-admin"), null,
                List.of(new SimpleGrantedAuthority("ROLE_SUPER_ADMIN")));
        when(service.me("delegated-admin")).thenReturn(new AdminService.Administrator(
                "delegated-admin", "manager", "管理员", "admin"));
        mvc.perform(get("/api/v1/admin/me").with(authentication(principal))
                .header("Authorization", BEARER).header("X-Admin-Grant", grant))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.role").value("admin"));
        for (String endpoint : List.of("overview", "users"))
            mvc.perform(get("/api/v1/admin/" + endpoint).with(authentication(principal))
                    .header("Authorization", BEARER).header("X-Admin-Grant", grant))
                    .andExpect(status().isOk());
        for (String method : List.of("POST", "DELETE"))
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                    .request(org.springframework.http.HttpMethod.valueOf(method), "/api/v1/admin/users/target/administrator")
                    .with(authentication(principal)).header("Authorization", BEARER).header("X-Admin-Grant", grant))
                    .andExpect(status().isForbidden());
        verify(access, never()).grant(any(), any());
        verify(access, never()).revoke(any(), any());
    }

    @Test void onlySuperAdministratorCanGrantAndRevokeAndTheNewKeyResponseIsNotCacheable() throws Exception {
        when(access.grant("allowed-admin", "target")).thenReturn(new AdminAccessService.GrantedAdministrator(
                "newly-generated-test-key", new AdminService.Administrator("target", "user", "用户", "admin")));
        mvc.perform(post("/api/v1/admin/users/target/administrator").with(unlockedAdministrator()))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.accessKey").value("newly-generated-test-key"))
                .andExpect(jsonPath("$.data.administrator.role").value("admin"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header()
                        .string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")));
        mvc.perform(delete("/api/v1/admin/users/target/administrator").with(unlockedAdministrator()))
                .andExpect(status().isNoContent());
        verify(access).grant("allowed-admin", "target");
        verify(access).revoke("allowed-admin", "target");
    }

    @Test void onlyExplicitRememberDeviceIssuesAPersistentCredential() throws Exception {
        when(service.me("allowed-admin")).thenReturn(
                new AdminService.Administrator("allowed-admin", "manager", "管理员", "super_admin"));
        when(devices.remember(eq("allowed-admin"), eq(BEARER), any())).thenReturn(
                new AdminDeviceSessionService.DeviceCredential(BEARER.substring(7), "r".repeat(43)));
        mvc.perform(post("/api/v1/admin/unlock").with(authentication(account("allowed-admin")))
                .header("Authorization", BEARER).contentType(MediaType.APPLICATION_JSON)
                .content("{\"key\":\"" + ADMIN_KEY + "\",\"rememberDevice\":true}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.refreshToken").value("r".repeat(43)))
                .andExpect(jsonPath("$.data.accessToken").value(BEARER.substring(7)))
                .andExpect(jsonPath("$.data.refreshExpiresAt").doesNotExist());
    }

    @Test void deviceResumeWorksWithoutAnAuthenticatedBearerOrOldGrant() throws Exception {
        String token = "r".repeat(43);
        when(devices.resume(token, BEARER)).thenReturn(new AdminDeviceSessionService.Resumed(
                "allowed-admin", "new-session-token", "new-grant-token", Instant.now().plusSeconds(1800), token));
        when(service.me("allowed-admin")).thenReturn(
                new AdminService.Administrator("allowed-admin", "manager", "管理员", "super_admin"));
        // The repository deliberately returns no normal session: this header is expired.
        mvc.perform(post("/api/v1/admin/resume").header("Authorization", BEARER)
                .contentType(MediaType.APPLICATION_JSON).content("{\"refreshToken\":\"" + token + "\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.accessToken").value("new-session-token"))
                .andExpect(jsonPath("$.data.refreshToken").value(token));
        verify(limiter).check(any(), eq("admin-resume"), eq(30), eq(java.time.Duration.ofMinutes(15)));
    }

    @Test void deviceLogoutWorksAfterOrdinarySessionExpiryAndDoesNotRequireAnAdministratorRoleClaim() throws Exception {
        String token = "r".repeat(43);
        mvc.perform(post("/api/v1/admin/device-session/logout").contentType(MediaType.APPLICATION_JSON)
                .content("{\"refreshToken\":\"" + token + "\"}"))
                .andExpect(status().isNoContent());
        verify(devices).logout(token);
        verify(sessions, never()).revokeAllForUser(any(), any());
    }

    @Test void malformedDeviceTokensAreRejectedBeforeTheCredentialService() throws Exception {
        for (String path : List.of("/resume", "/device-session/logout"))
            mvc.perform(post("/api/v1/admin" + path).contentType(MediaType.APPLICATION_JSON)
                    .content("{\"refreshToken\":\"bad-token\"}"))
                    .andExpect(status().isBadRequest());
        verifyNoInteractions(devices);
    }
}
