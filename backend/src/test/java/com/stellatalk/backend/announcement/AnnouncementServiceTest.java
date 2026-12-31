package com.stellatalk.backend.announcement;

import static com.stellatalk.backend.announcement.AnnouncementModels.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.stellatalk.backend.admin.AdminAccessService;
import com.stellatalk.backend.common.ApiException;
import java.sql.ResultSet;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

@ExtendWith(MockitoExtension.class)
class AnnouncementServiceTest {
    private static final String ID = "34d33eb5-0ba8-4c63-8678-07998ca7a72e";
    private static final Instant NOW = Instant.parse("2026-11-12T14:00:00Z");
    @Mock JdbcTemplate jdbc;
    @Mock AdminAccessService adminAccess;
    private AnnouncementService service;

    @BeforeEach void setUp() { service = new AnnouncementService(jdbc, Clock.fixed(NOW, ZoneOffset.UTC), adminAccess); }

    @Test void validatesRequiredTextAndRejectsInvalidLevelsBeforeDatabaseAccess() {
        for (SaveRequest request : java.util.Arrays.asList(null,
                new SaveRequest(" ", "正文", "info", null, null),
                new SaveRequest("标题", " ", "info", null, null),
                new SaveRequest("长".repeat(101), "正文", "info", null, null),
                new SaveRequest("标题", "长".repeat(10_001), "info", null, null),
                new SaveRequest("标题", "正文", null, null, null),
                new SaveRequest("标题", "正文", "warning", null, null),
                new SaveRequest("标\u0000题", "正文", "info", null, null),
                new SaveRequest("标题", "正\u0000文", "info", null, null))) {
            ApiException error = assertThrows(ApiException.class, () -> service.create("admin", request));
            assertEquals(HttpStatus.BAD_REQUEST, error.getStatus());
        }
        verifyNoInteractions(jdbc);
    }

    @Test void keepsPlainTextAsTextNormalizesLinesAndSupportsUnicodeCharacterLimits() {
        SaveRequest result = AnnouncementService.validate(new SaveRequest("  🌸".strip() + "🌸".repeat(99),
                " <script>alert(1)</script>\r\n第二行\r第三行 ", "important", " 下载 ", " https://app.example.org/ "));
        assertEquals(100, result.title().codePointCount(0, result.title().length()));
        assertEquals("<script>alert(1)</script>\n第二行\n第三行", result.content());
        assertEquals("下载", result.actionLabel());
        assertEquals("https://app.example.org/", result.actionUrl());
        assertNull(AnnouncementService.validate(new SaveRequest("标题", "正文", "info", " ", "")).actionUrl());
    }

    @Test void actionLabelAndUrlMustBePairedAndUnsafeSchemesCredentialsAndMalformedUrlsAreRejected() {
        for (String url : List.of("http://example.com", "javascript:alert(1)", "data:text/html,x", "//example.com",
                "https://user:password@example.com/path", "https:///path", "https://example.com/a\nb",
                "https://example.com/a b", "https://example.com:0", "https://example.com:65536", "https://")) {
            assertThrows(ApiException.class, () -> AnnouncementService.validate(
                    new SaveRequest("标题", "正文", "info", "查看", url)), url);
        }
        assertThrows(ApiException.class, () -> AnnouncementService.validate(new SaveRequest("标题", "正文", "info", "查看", null)));
        assertThrows(ApiException.class, () -> AnnouncementService.validate(new SaveRequest("标题", "正文", "info", null, "https://example.com")));
        assertThrows(ApiException.class, () -> AnnouncementService.validate(new SaveRequest("标题", "正文", "info", "长".repeat(31), "https://example.com")));
        assertThrows(ApiException.class, () -> AnnouncementService.validate(new SaveRequest("标题", "正文", "info", "查看", "https://example.com/" + "a".repeat(2048))));
    }

    @Test void reminderAndSponsorshipFlagsSurviveValidationAndLegacyRequestsDefaultToFalse() {
        SaveRequest legacy = AnnouncementService.validate(new SaveRequest("标题", "正文", "info", null, null));
        assertFalse(legacy.dailyReminder());
        assertFalse(legacy.sponsorship());
        SaveRequest configured = AnnouncementService.validate(new SaveRequest(" 标题 ", " 正文 ", "info", null, null, true, true));
        assertTrue(configured.dailyReminder());
        assertTrue(configured.sponsorship());
        assertEquals("标题", configured.title());
    }

    @Test void boundsPaginationAndRejectsMalformedIdsBeforeDatabaseAccess() {
        for (int[] page : new int[][] {{-1,20},{100_001,20},{0,0},{0,101}}) {
            assertThrows(ApiException.class, () -> service.list("user", page[0], page[1]));
            assertThrows(ApiException.class, () -> service.adminList(page[0], page[1]));
        }
        for (String id : List.of("missing", "x' OR 1=1", "", "../../users")) {
            assertEquals(HttpStatus.NOT_FOUND, assertThrows(ApiException.class, () -> service.get("user", id)).getStatus());
            assertThrows(ApiException.class, () -> service.read("user", id));
        }
        verifyNoInteractions(jdbc);
    }

    @Test void feedOnlySelectsPublishedRowsAndJoinsTheCurrentAccountsCurrentPublicationReceipt() {
        when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class))).thenAnswer(call ->
                ((String) call.getArgument(0)).contains("r.read_at IS NULL") ? 2L : 21L);
        AnnouncementPage result = service.list("user-a", 1, 20);
        assertEquals(21, result.total());
        assertEquals(2, result.totalPages());
        assertEquals(2, result.unreadCount());
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).query(sql.capture(), any(RowMapper.class), eq("user-a"), eq(20), eq(20L));
        assertTrue(sql.getValue().contains("a.published = TRUE"));
        assertTrue(sql.getValue().contains("r.user_id = ?"));
        assertTrue(sql.getValue().contains("r.publication_version = a.publication_version"));
        assertTrue(sql.getValue().contains("ORDER BY a.published_at DESC, a.id DESC LIMIT ? OFFSET ?"));
        assertNull(result.dailyAnnouncement());
    }

    @Test void dailyAnnouncementIsIndependentOfTheRequestedPageAndIncludesTheCurrentReadReceipt() {
        Announcement daily = new Announcement(ID, "常驻公告", "赞赏支持", "info", null, null, NOW, NOW, 2, true, true);
        when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class))).thenReturn(21L);
        when(jdbc.query(anyString(), any(RowMapper.class), any(Object[].class))).thenAnswer(call ->
                ((String) call.getArgument(0)).contains("a.daily_reminder = TRUE") ? List.of(daily) : List.of());
        AnnouncementPage page = service.list("user-a", 2, 20);
        assertTrue(page.items().isEmpty());
        assertEquals(daily, page.dailyAnnouncement());
        assertEquals(NOW, page.dailyAnnouncement().readAt());
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).query(sql.capture(), any(RowMapper.class), eq("user-a"));
        assertTrue(sql.getValue().contains("a.published = TRUE AND a.daily_reminder = TRUE"));
        assertTrue(sql.getValue().contains("ORDER BY a.published_at DESC, a.id DESC LIMIT 1"));
        assertFalse(sql.getValue().contains("r.read_at IS NULL"));
    }

    @Test void draftOrWithdrawnAnnouncementsAreNotVisibleAndReadingDoesNotImplicitlyMarkRead() {
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(ApiException.class, () -> service.get("user-a", ID)).getStatus());
        verify(jdbc).query(contains("a.id = ? AND a.published = TRUE"), any(RowMapper.class), eq("user-a"), eq(ID));
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test void readIsScopedToUserAndPublicationAndPreservesTheFirstReceiptForRepeatedReads() throws Exception {
        lockRow(true, 7);
        service.read("user-a", ID);
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).update(sql.capture(), eq("user-a"), eq(ID), eq(7L), eq(Timestamp.from(NOW)));
        assertTrue(sql.getValue().contains("ON DUPLICATE KEY UPDATE"));
        assertTrue(sql.getValue().contains("announcement_reads.publication_version = VALUES(publication_version)"));
        assertTrue(sql.getValue().contains("announcement_reads.read_at, VALUES(read_at)"));
        verify(jdbc).query(contains("FOR UPDATE"), any(RowMapper.class), eq(ID));
    }

    @Test void readRefusesDraftsWithoutWritingAReceipt() throws Exception {
        lockRow(false, 0);
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(ApiException.class, () -> service.read("user-a", ID)).getStatus());
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test void anOldRenderedPublicationCannotAcknowledgeTheNewPublication() throws Exception {
        lockRow(true, 8);
        ApiException error = assertThrows(ApiException.class, () -> service.read("user-a", ID, 7L));
        assertEquals(HttpStatus.CONFLICT, error.getStatus());
        assertEquals("ANNOUNCEMENT_UPDATED", error.getCode());
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test void readAllOnlyMarksCurrentlyPublishedRowsForTheCallingAccount() {
        service.readAll("user-a");
        verify(jdbc).update(contains("FROM announcements a WHERE a.published = TRUE"), eq("user-a"), eq(Timestamp.from(NOW)));
    }

    @Test void publishedContentRequiresWithdrawalBeforeEditingAndPublishingIsIdempotent() throws Exception {
        lockRow(true, 3);
        assertEquals("ANNOUNCEMENT_PUBLISHED", assertThrows(ApiException.class, () -> service.update("admin", ID,
                new SaveRequest("标题", "正文", "info", null, null))).getCode());
        assertTrue(service.publish("admin", ID).published());
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test void everyFreshPublicationIncrementsRevisionSoOldReceiptsCannotHideAnEditedAnnouncement() throws Exception {
        lockRow(false, 4);
        when(jdbc.query(eq("SELECT * FROM announcements WHERE id = ?"), any(RowMapper.class), eq(ID)))
                .thenReturn(List.of(view(true)));
        assertTrue(service.publish("admin", ID).published());
        verify(jdbc).update(contains("publication_version = publication_version + 1"),
                eq(Timestamp.from(NOW)), eq(Timestamp.from(NOW)), eq("admin"), eq(ID));
    }

    @Test void createsADraftWithActorAndTimesAndDoesNotFanOutToEveryUser() {
        when(jdbc.query(eq("SELECT * FROM announcements WHERE id = ?"), any(RowMapper.class), anyString()))
                .thenReturn(List.of(view(false)));
        service.create("admin", new SaveRequest(" 标题 ", " 正文 ", "info", null, null));
        verify(jdbc).update(contains("FALSE, 0, NULL"), anyString(), eq("标题"), eq("正文"), eq("info"), isNull(), isNull(),
                eq(false), eq(false), eq(Timestamp.from(NOW)), eq(Timestamp.from(NOW)), eq("admin"), eq("admin"));
        verify(jdbc, never()).update(contains("announcement_reads"), any(Object[].class));
    }

    @Test void updatingADraftPersistsTheReminderAndSponsorshipSettings() throws Exception {
        when(adminAccess.isSuperAdministrator("admin")).thenReturn(true);
        lockRow(false, 1);
        when(jdbc.query(eq("SELECT * FROM announcements WHERE id = ?"), any(RowMapper.class), eq(ID)))
                .thenReturn(List.of(view(false)));
        service.update("admin", ID, new SaveRequest("标题", "正文", "info", null, null, true, false));
        verify(jdbc).update(contains("daily_reminder = ?, sponsorship = ?"), eq("标题"), eq("正文"), eq("info"),
                isNull(), isNull(), eq(true), eq(false), eq(Timestamp.from(NOW)), eq("admin"), eq(ID));
    }

    @Test void delegatedAdministratorCannotCreateEitherRestrictedAnnouncementType() {
        for (boolean[] flags : new boolean[][] {{true, false}, {false, true}, {true, true}}) {
            ApiException error = assertThrows(ApiException.class, () -> service.create("delegated-admin",
                    new SaveRequest("标题", "正文", "info", null, null, flags[0], flags[1])));
            assertEquals(HttpStatus.FORBIDDEN, error.getStatus());
            assertEquals("FORBIDDEN", error.getCode());
            assertTrue(error.getSafeMessage().contains("只有超级管理员"));
        }
        verifyNoInteractions(jdbc);
    }

    @Test void delegatedAdministratorCannotTurnAnOrdinaryDraftIntoEitherRestrictedType() throws Exception {
        lockRow(false, 0);
        for (boolean[] flags : new boolean[][] {{true, false}, {false, true}}) {
            ApiException error = assertThrows(ApiException.class, () -> service.update("delegated-admin", ID,
                    new SaveRequest("标题", "正文", "info", null, null, flags[0], flags[1])));
            assertEquals(HttpStatus.FORBIDDEN, error.getStatus());
        }
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test void delegatedAdministratorCannotClearFlagsOrEditAnExistingRestrictedDraft() throws Exception {
        for (boolean[] flags : new boolean[][] {{true, false}, {false, true}}) {
            lockRow(false, 1, flags[0], flags[1]);
            for (SaveRequest request : List.of(new SaveRequest("改为普通公告", "正文", "info", null, null),
                    new SaveRequest("保持受限类型", "正文", "info", null, null, flags[0], flags[1]))) {
                ApiException error = assertThrows(ApiException.class,
                        () -> service.update("delegated-admin", ID, request));
                assertEquals(HttpStatus.FORBIDDEN, error.getStatus());
                assertEquals("FORBIDDEN", error.getCode());
            }
        }
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test void publishingChecksStoredFlagsEvenWithoutPayloadAndWhenAlreadyPublished() throws Exception {
        for (boolean[] flags : new boolean[][] {{true, false}, {false, true}}) {
            for (boolean published : new boolean[] {false, true}) {
                lockRow(published, 2, flags[0], flags[1]);
                ApiException error = assertThrows(ApiException.class, () -> service.publish("delegated-admin", ID));
                assertEquals(HttpStatus.FORBIDDEN, error.getStatus());
                assertEquals("FORBIDDEN", error.getCode());
            }
        }
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test void superAdministratorCanCreateBothRestrictedTypesAndPublishAStoredRestrictedDraft() throws Exception {
        when(adminAccess.isSuperAdministrator("super-admin")).thenReturn(true);
        when(jdbc.query(eq("SELECT * FROM announcements WHERE id = ?"), any(RowMapper.class), anyString()))
                .thenReturn(List.of(view(false)));
        service.create("super-admin", new SaveRequest("常驻公告", "正文", "info", null, null, true, false));
        service.create("super-admin", new SaveRequest("赞赏公告", "正文", "info", null, null, false, true));
        verify(jdbc).update(contains("INSERT INTO announcements"), anyString(), eq("常驻公告"), eq("正文"),
                eq("info"), isNull(), isNull(), eq(true), eq(false), eq(Timestamp.from(NOW)), eq(Timestamp.from(NOW)),
                eq("super-admin"), eq("super-admin"));
        verify(jdbc).update(contains("INSERT INTO announcements"), anyString(), eq("赞赏公告"), eq("正文"),
                eq("info"), isNull(), isNull(), eq(false), eq(true), eq(Timestamp.from(NOW)), eq(Timestamp.from(NOW)),
                eq("super-admin"), eq("super-admin"));
        lockRow(false, 0, true, true);
        service.publish("super-admin", ID);
        verify(jdbc).update(contains("publication_version = publication_version + 1"),
                eq(Timestamp.from(NOW)), eq(Timestamp.from(NOW)), eq("super-admin"), eq(ID));
    }

    @Test void superAdministratorCanRemoveRestrictedFlagsFromADraft() throws Exception {
        when(adminAccess.isSuperAdministrator("super-admin")).thenReturn(true);
        lockRow(false, 1, true, true);
        when(jdbc.query(eq("SELECT * FROM announcements WHERE id = ?"), any(RowMapper.class), eq(ID)))
                .thenReturn(List.of(view(false)));
        service.update("super-admin", ID, new SaveRequest("普通公告", "正文", "info", null, null));
        verify(jdbc).update(contains("daily_reminder = ?, sponsorship = ?"), eq("普通公告"), eq("正文"), eq("info"),
                isNull(), isNull(), eq(false), eq(false), eq(Timestamp.from(NOW)), eq("super-admin"), eq(ID));
    }

    private void lockRow(boolean published, long version) throws Exception {
        lockRow(published, version, false, false);
    }

    private void lockRow(boolean published, long version, boolean dailyReminder, boolean sponsorship) throws Exception {
        ResultSet rs = mock(ResultSet.class);
        when(rs.getString("id")).thenReturn(ID);
        when(rs.getString("title")).thenReturn("标题");
        when(rs.getString("content")).thenReturn("正文");
        when(rs.getString("level")).thenReturn("info");
        when(rs.getBoolean("published")).thenReturn(published);
        when(rs.getBoolean("daily_reminder")).thenReturn(dailyReminder);
        when(rs.getBoolean("sponsorship")).thenReturn(sponsorship);
        when(rs.getLong("publication_version")).thenReturn(version);
        when(rs.getObject(anyString(), eq(LocalDateTime.class))).thenReturn(LocalDateTime.ofInstant(NOW, ZoneOffset.UTC));
        when(jdbc.query(contains("FOR UPDATE"), any(RowMapper.class), eq(ID))).thenAnswer(call -> {
            RowMapper<?> mapper = call.getArgument(1);
            return List.of(mapper.mapRow(rs, 0));
        });
    }

    private AdminAnnouncement view(boolean published) {
        return new AdminAnnouncement(ID, "标题", "正文", "info", null, null, published, published ? NOW : null, NOW, NOW);
    }
}
