package com.stellatalk.backend.announcement;

import static com.stellatalk.backend.announcement.AnnouncementModels.*;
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
import com.stellatalk.backend.common.ApiException;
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
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@WebMvcTest({AnnouncementController.class, AdminAnnouncementController.class})
@Import({SecurityConfig.class, AnnouncementControllerTest.TimeConfiguration.class})
@EnableConfigurationProperties(CorsProperties.class)
@TestPropertySource(properties = "app.cors.allowed-origins=https://localhost")
class AnnouncementControllerTest {
    private static final String ID = "34d33eb5-0ba8-4c63-8678-07998ca7a72e";
    private static final String KEY = "test-administrator-key";
    private static final String BEARER = "Bearer " + "session-a-".repeat(6);
    private static final Instant NOW = Instant.parse("2026-11-12T14:00:00Z");
    @Autowired MockMvc mvc;
    @Autowired AdminGrantService grants;
    @MockitoBean AnnouncementService service;
    @MockitoBean AuthRateLimiter limiter;
    @MockitoBean AuthSessionRepository sessions;
    @MockitoBean AdminAccessService access;

    @TestConfiguration static class TimeConfiguration {
        @Bean Clock clock() { return Clock.systemUTC(); }
    }

    @BeforeEach void configureAdministrator() {
        when(access.accessFor("allowed-admin")).thenReturn(new AdminAccessService.Access("admin",
                new BCryptPasswordEncoder(4).encode(KEY), "test-version"));
        when(access.accessFor("super-admin")).thenReturn(new AdminAccessService.Access("super_admin",
                new BCryptPasswordEncoder(4).encode(KEY), "super-version"));
    }

    private RequestPostProcessor account(String id) {
        return authentication(new UsernamePasswordAuthenticationToken(new UserPrincipal(id), null, List.of()));
    }
    private RequestPostProcessor administrator() {
        return administrator("allowed-admin");
    }
    private RequestPostProcessor administrator(String userId) {
        String grant = grants.unlock(userId, BEARER, KEY).grantToken();
        return request -> {
            request.addHeader("Authorization", BEARER);
            request.addHeader("X-Admin-Grant", grant);
            return account(userId).postProcessRequest(request);
        };
    }

    @Test void anonymousClientsCannotReadOrChangeAnnouncements() throws Exception {
        mvc.perform(get("/api/v1/announcements")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/announcements/" + ID)).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/announcements/" + ID + "/read")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/admin/announcements")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/admin/announcements").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test void ordinaryAndLockedAdminAccountsCannotManageAnnouncements() throws Exception {
        for (String user : List.of("ordinary-user", "allowed-admin")) {
            mvc.perform(get("/api/v1/admin/announcements").with(account(user)).header("Authorization", BEARER))
                    .andExpect(status().isForbidden());
            mvc.perform(post("/api/v1/admin/announcements").with(account(user)).header("Authorization", BEARER)
                    .contentType(MediaType.APPLICATION_JSON).content("{\"title\":\"标题\",\"content\":\"正文\",\"level\":\"info\"}"))
                    .andExpect(status().isForbidden());
            for (String action : List.of("publish", "withdraw"))
                mvc.perform(post("/api/v1/admin/announcements/" + ID + "/" + action).with(account(user))
                        .header("Authorization", BEARER)).andExpect(status().isForbidden());
        }
        verifyNoInteractions(service);
    }

    @Test void feedUsesTheVerifiedUserReturnsUnreadCountAndDisablesCaching() throws Exception {
        when(service.list("user-a", 0, 20)).thenReturn(new AnnouncementPage(List.of(
                new Announcement(ID, "标题", "<script>alert(1)</script>", "important", null, null, NOW, null, 3)), 1, 0, 20, 1, 1));
        mvc.perform(get("/api/v1/announcements?userId=someone-else").with(account("user-a")))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data.unreadCount").value(1))
                .andExpect(jsonPath("$.data.items[0].content").value("<script>alert(1)</script>"))
                .andExpect(jsonPath("$.data.items[0].readAt").isEmpty())
                .andExpect(jsonPath("$.data.items[0].publicationVersion").value(3))
                .andExpect(jsonPath("$.data.items[0].dailyReminder").value(false))
                .andExpect(jsonPath("$.data.items[0].sponsorship").value(false))
                .andExpect(jsonPath("$.data.dailyAnnouncement").isEmpty())
                .andExpect(jsonPath("$.data.items[0].createdBy").doesNotExist());
        verify(service).list("user-a", 0, 20);
    }

    @Test void dailyAnnouncementIsReturnedAlongsideAnEmptyPageEvenAfterItHasBeenRead() throws Exception {
        Announcement daily = new Announcement(ID, "常驻公告", "赞赏支持", "info", null, null, NOW, NOW, 2, true, true);
        when(service.list("user-a", 3, 20)).thenReturn(new AnnouncementPage(List.of(), 1, 3, 20, 1, 0, daily));
        mvc.perform(get("/api/v1/announcements?page=3").with(account("user-a")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items").isEmpty())
                .andExpect(jsonPath("$.data.unreadCount").value(0))
                .andExpect(jsonPath("$.data.dailyAnnouncement.id").value(ID))
                .andExpect(jsonPath("$.data.dailyAnnouncement.dailyReminder").value(true))
                .andExpect(jsonPath("$.data.dailyAnnouncement.sponsorship").value(true))
                .andExpect(jsonPath("$.data.dailyAnnouncement.readAt").value(NOW.toString()));
    }

    @Test void readAndReadAllOnlyAcknowledgeTheAuthenticatedAccount() throws Exception {
        mvc.perform(post("/api/v1/announcements/" + ID + "/read?userId=another").with(account("user-a")))
                .andExpect(status().isNoContent()).andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(post("/api/v1/announcements/read-all").with(account("user-a"))).andExpect(status().isNoContent());
        verify(service).read("user-a", ID);
        verify(service).readAll("user-a");
    }

    @Test void publishedDetailIsAvailableButNotFoundDraftsReturnTheSafe404() throws Exception {
        when(service.get("user-a", ID)).thenThrow(new ApiException(HttpStatus.NOT_FOUND, "ANNOUNCEMENT_NOT_FOUND", "公告不存在或已撤下。"));
        mvc.perform(get("/api/v1/announcements/" + ID).with(account("user-a")))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.error.code").value("ANNOUNCEMENT_NOT_FOUND"));
    }

    @Test void versionedReadForwardsTheRenderedRevisionAndRejectsAnEmptyVersionBody() throws Exception {
        mvc.perform(post("/api/v1/announcements/" + ID + "/read").with(account("user-a"))
                .contentType(MediaType.APPLICATION_JSON).content("{\"publicationVersion\":3}"))
                .andExpect(status().isNoContent());
        verify(service).read("user-a", ID, 3L);
        mvc.perform(post("/api/v1/announcements/" + ID + "/read").with(account("user-a"))
                .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
        verify(service, never()).read("user-a", ID);
    }

    @Test void unlockedAdministratorCanCreateEditPublishAndWithdrawUsingItsOwnActorId() throws Exception {
        var draft = new AdminAnnouncement(ID, "标题", "正文", "info", null, null, false, null, NOW, NOW);
        when(service.create(eq("allowed-admin"), any(SaveRequest.class))).thenReturn(draft);
        when(service.update(eq("allowed-admin"), eq(ID), any(SaveRequest.class))).thenReturn(draft);
        when(service.publish("allowed-admin", ID)).thenReturn(draft);
        when(service.withdraw("allowed-admin", ID)).thenReturn(draft);
        mvc.perform(post("/api/v1/admin/announcements?userId=another").with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"title\":\"标题\",\"content\":\"正文\",\"level\":\"info\"}"))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.published").value(false));
        mvc.perform(put("/api/v1/admin/announcements/" + ID).with(administrator()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"title\":\"标题\",\"content\":\"正文\",\"level\":\"info\"}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/v1/admin/announcements/" + ID + "/publish").with(administrator())).andExpect(status().isOk());
        mvc.perform(post("/api/v1/admin/announcements/" + ID + "/withdraw").with(administrator())).andExpect(status().isOk());
        verify(service).create(eq("allowed-admin"), argThat(body -> body.title().equals("标题")
                && !body.dailyReminder() && !body.sponsorship()));
        verify(service).update(eq("allowed-admin"), eq(ID), any());
        verify(service).publish("allowed-admin", ID);
        verify(service).withdraw("allowed-admin", ID);
    }

    @Test void superAdministratorCanConfigureDailyReminderAndSponsorshipWhenSavingADraft() throws Exception {
        var draft = new AdminAnnouncement(ID, "常驻公告", "正文", "info", null, null, false, null, NOW, NOW, true, true);
        when(service.create(eq("super-admin"), any(SaveRequest.class))).thenReturn(draft);
        mvc.perform(post("/api/v1/admin/announcements").with(administrator("super-admin")).contentType(MediaType.APPLICATION_JSON)
                .content("{\"title\":\"常驻公告\",\"content\":\"正文\",\"level\":\"info\",\"dailyReminder\":true,\"sponsorship\":true}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.dailyReminder").value(true))
                .andExpect(jsonPath("$.data.sponsorship").value(true));
        verify(service).create(eq("super-admin"), argThat(body -> body.dailyReminder() && body.sponsorship()));
    }

    @Test void restrictedAnnouncementDenialsReturnSafe403ForSaveAndPayloadFreePublish() throws Exception {
        ApiException forbidden = new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN",
                "只有超级管理员可以创建、修改或发布常驻公告和赞赏公告。");
        when(service.create(eq("allowed-admin"), any())).thenThrow(forbidden);
        when(service.update(eq("allowed-admin"), eq(ID), any())).thenThrow(forbidden);
        when(service.publish("allowed-admin", ID)).thenThrow(forbidden);
        String body = "{\"title\":\"受限公告\",\"content\":\"正文\",\"level\":\"info\",\"dailyReminder\":true,\"sponsorship\":true}";
        for (var request : List.of(post("/api/v1/admin/announcements"), put("/api/v1/admin/announcements/" + ID))) {
            mvc.perform(request.with(administrator()).contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isForbidden()).andExpect(jsonPath("$.error.code").value("FORBIDDEN"))
                    .andExpect(jsonPath("$.error.safeMessage").value(forbidden.getSafeMessage()));
        }
        mvc.perform(post("/api/v1/admin/announcements/" + ID + "/publish").with(administrator()))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error.code").value("FORBIDDEN"))
                .andExpect(jsonPath("$.error.safeMessage").value(forbidden.getSafeMessage()));
        verify(service).publish("allowed-admin", ID);
    }

    @Test void malformedPageNumbersReturn400ForUserAndAdminFeeds() throws Exception {
        mvc.perform(get("/api/v1/announcements?page=nope").with(account("user-a")))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("VALIDATION"));
        mvc.perform(get("/api/v1/admin/announcements?size=999999999999999999").with(administrator()))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("VALIDATION"));
        verifyNoInteractions(service);
    }
}
