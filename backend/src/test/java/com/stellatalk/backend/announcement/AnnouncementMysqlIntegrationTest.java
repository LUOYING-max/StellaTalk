package com.stellatalk.backend.announcement;

import static com.stellatalk.backend.announcement.AnnouncementModels.*;
import static org.junit.jupiter.api.Assertions.*;

import com.stellatalk.backend.admin.AdminAccessService;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.AdminProperties;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

/** Opt-in only: the harness creates a dedicated mysqld with a private temporary data directory. */
@EnabledIfEnvironmentVariable(named = "ANNOUNCEMENT_TEST_JDBC_URL",
        matches = "jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/announcement_test_[a-z0-9_]+\\?.*")
class AnnouncementMysqlIntegrationTest {
    private static final Instant NOW = Instant.parse("2026-11-12T14:00:00Z");
    private static DriverManagerDataSource dataSource;
    private static JdbcTemplate jdbc;
    private static AnnouncementService service;

    @BeforeAll static void migrateIsolatedDatabaseAndCreateTransactionalService() throws Exception {
        String url = System.getenv("ANNOUNCEMENT_TEST_JDBC_URL");
        assertFalse(url.startsWith("jdbc:mysql://127.0.0.1:3306/"), "Never connect this test to the normal database port");
        dataSource = new DriverManagerDataSource(url, "root", "");
        jdbc = new JdbcTemplate(dataSource);
        String expectedDirectory = System.getenv("ANNOUNCEMENT_TEST_DATADIR");
        assertNotNull(expectedDirectory, "The isolated test harness must identify its private data directory");
        assertEquals(Path.of(expectedDirectory).toRealPath(), Path.of(jdbc.queryForObject("SELECT @@datadir", String.class)).toRealPath());
        assertTrue(jdbc.queryForObject("SELECT DATABASE()", String.class).startsWith("announcement_test_"));

        Path migrations = Files.createTempDirectory(Path.of(expectedDirectory).getParent(), "migration-");
        try (var sql = new ClassPathResource("db/migration/V10__announcements.sql").getInputStream()) {
            Files.copy(sql, migrations.resolve("V10__announcements.sql"));
        }
        Flyway flyway = Flyway.configure().dataSource(dataSource).locations("filesystem:" + migrations).load();
        assertEquals(1, flyway.migrate().migrationsExecuted);
        String legacyId = "ef803c83-94fb-4bf9-95d5-ad5b8f45e609";
        jdbc.update("""
                INSERT INTO announcements (id, title, content, level, created_at, updated_at, created_by, updated_by)
                VALUES (?, '旧公告', '原有正文', 'info', ?, ?, 'admin', 'admin')
                """, legacyId, Timestamp.from(NOW), Timestamp.from(NOW));
        try (var sql = new ClassPathResource("db/migration/V15__daily_announcements_and_sponsorship.sql").getInputStream()) {
            Files.copy(sql, migrations.resolve("V15__daily_announcements_and_sponsorship.sql"));
        }
        assertEquals(1, flyway.migrate().migrationsExecuted);
        assertEquals("原有正文", jdbc.queryForObject("SELECT content FROM announcements WHERE id = ?", String.class, legacyId));
        assertEquals(false, jdbc.queryForObject("SELECT daily_reminder FROM announcements WHERE id = ?", Boolean.class, legacyId));
        assertEquals(false, jdbc.queryForObject("SELECT sponsorship FROM announcements WHERE id = ?", Boolean.class, legacyId));
        assertEquals(0, flyway.migrate().migrationsExecuted);
        assertTrue(flyway.validateWithResult().validationSuccessful);

        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        var adminAccess = new AdminAccessService(new AdminProperties(Set.of("admin")), jdbc,
                new BCryptPasswordEncoder(4), clock);
        var target = new AnnouncementService(jdbc, clock, adminAccess);
        var proxy = new ProxyFactory(target);
        proxy.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(dataSource),
                new AnnotationTransactionAttributeSource()));
        service = (AnnouncementService) proxy.getProxy();
    }

    @BeforeEach void clearOnlyIsolatedTables() {
        jdbc.update("DELETE FROM announcement_reads");
        jdbc.update("DELETE FROM announcements");
    }

    @Test void draftPublishReadSwitchAccountWithdrawAndSameTimeRepublish() {
        AdminAnnouncement draft = service.create("admin-a", new SaveRequest("正式版本", "先备份再安装正式版。", "important",
                "前往官网", "https://app.example.org/"));
        assertFalse(draft.published());
        assertEquals(0, service.list("user-a", 0, 20).total());
        assertThrows(ApiException.class, () -> service.get("user-a", draft.id()));
        service.publish("admin-a", draft.id());
        service.publish("admin-a", draft.id());
        assertEquals(1L, jdbc.queryForObject("SELECT publication_version FROM announcements WHERE id = ?", Long.class, draft.id()));
        assertEquals(1, service.list("user-a", 0, 20).unreadCount());
        assertNull(service.get("user-a", draft.id()).readAt());
        assertThrows(ApiException.class, () -> service.update("admin-a", draft.id(), new SaveRequest("修订", "正文", "info", null, null)));

        service.read("user-a", draft.id());
        service.read("user-a", draft.id());
        assertEquals(NOW, service.get("user-a", draft.id()).readAt());
        assertEquals(0, service.list("user-a", 0, 20).unreadCount());
        assertEquals(1, service.list("user-b", 0, 20).unreadCount());
        assertEquals(1L, jdbc.queryForObject("SELECT COUNT(*) FROM announcement_reads", Long.class));

        service.withdraw("admin-a", draft.id());
        service.withdraw("admin-a", draft.id());
        assertEquals(0, service.list("user-a", 0, 20).total());
        assertThrows(ApiException.class, () -> service.read("user-a", draft.id()));
        service.update("admin-a", draft.id(), new SaveRequest("修订版", "修订正文", "info", null, null));
        service.publish("admin-a", draft.id());
        assertEquals(NOW, service.get("user-a", draft.id()).publishedAt());
        assertEquals(1, service.list("user-a", 0, 20).unreadCount());
        assertNull(service.get("user-a", draft.id()).readAt());
        assertEquals(2, service.get("user-a", draft.id()).publicationVersion());
        assertEquals("ANNOUNCEMENT_UPDATED", assertThrows(ApiException.class,
                () -> service.read("user-a", draft.id(), 1L)).getCode());
        assertEquals(1, service.list("user-a", 0, 20).unreadCount());
        service.read("user-a", draft.id(), 2L);
        assertEquals(0, service.list("user-a", 0, 20).unreadCount());
        assertEquals(2L, jdbc.queryForObject("SELECT publication_version FROM announcement_reads WHERE user_id = ?", Long.class, "user-a"));
    }

    @Test void paginationAndReadAllAreScopedToPublishedAnnouncementsAndUser() {
        for (int i = 0; i < 4; i++) {
            var item = service.create("admin", new SaveRequest("标题" + i, "正文", "info", null, null));
            if (i != 3) service.publish("admin", item.id());
        }
        var page = service.list("user-a", 1, 2);
        assertEquals(3, page.total());
        assertEquals(2, page.totalPages());
        assertEquals(1, page.items().size());
        assertEquals(3, page.unreadCount());
        assertEquals(4, service.adminList(0, 2).total());
        service.readAll("user-a");
        service.readAll("user-a");
        assertEquals(0, service.list("user-a", 0, 20).unreadCount());
        assertEquals(3, service.list("user-b", 0, 20).unreadCount());
        assertEquals(3L, jdbc.queryForObject("SELECT COUNT(*) FROM announcement_reads", Long.class));
    }

    @Test void dailyAnnouncementIsAvailableOutsidePaginationAfterReadingAndFallsBackWhenWithdrawn() {
        var older = service.create("admin", new SaveRequest("常驻公告", "赞赏支持", "info", null, null, true, true));
        service.publish("admin", older.id());
        service.read("user-a", older.id());
        var ordinary = service.create("admin", new SaveRequest("普通新公告", "普通正文", "info", null, null));
        service.publish("admin", ordinary.id());
        jdbc.update("UPDATE announcements SET published_at = ? WHERE id = ?", Timestamp.from(NOW.plusSeconds(1)), ordinary.id());

        var firstPage = service.list("user-a", 0, 1);
        assertEquals(ordinary.id(), firstPage.items().getFirst().id());
        assertEquals(older.id(), firstPage.dailyAnnouncement().id());
        assertEquals(NOW, firstPage.dailyAnnouncement().readAt());
        assertTrue(firstPage.dailyAnnouncement().sponsorship());
        var emptyPage = service.list("user-a", 10, 1);
        assertTrue(emptyPage.items().isEmpty());
        assertEquals(older.id(), emptyPage.dailyAnnouncement().id());
        assertEquals(1, emptyPage.unreadCount());

        var newest = service.create("admin", new SaveRequest("最新常驻公告", "不展示赞赏码", "info", null, null, true, false));
        service.publish("admin", newest.id());
        jdbc.update("UPDATE announcements SET published_at = ? WHERE id = ?", Timestamp.from(NOW.plusSeconds(2)), newest.id());
        assertEquals(newest.id(), service.list("user-a", 10, 1).dailyAnnouncement().id());
        assertFalse(service.list("user-a", 10, 1).dailyAnnouncement().sponsorship());
        service.readAll("user-a");
        assertEquals(0, service.list("user-a", 0, 1).unreadCount());
        assertEquals(newest.id(), service.list("user-a", 0, 1).dailyAnnouncement().id());
        service.withdraw("admin", newest.id());
        assertEquals(older.id(), service.list("user-a", 0, 1).dailyAnnouncement().id());
        service.withdraw("admin", older.id());
        assertNull(service.list("user-a", 0, 1).dailyAnnouncement());
        assertEquals(ordinary.id(), service.list("user-a", 0, 1).items().getFirst().id());
    }

    @Test void draftSettingsPersistAndPublishedSettingsRequireWithdrawalBeforeEditing() {
        var draft = service.create("admin", new SaveRequest("旧式请求", "正文", "info", null, null));
        assertFalse(draft.dailyReminder());
        assertFalse(draft.sponsorship());
        var configured = service.update("admin", draft.id(), new SaveRequest("常驻公告", "正文", "info", null, null, true, true));
        assertTrue(configured.dailyReminder());
        assertTrue(configured.sponsorship());
        assertTrue(service.adminList(0, 20).items().getFirst().dailyReminder());
        service.publish("admin", draft.id());
        assertTrue(service.get("user-a", draft.id()).dailyReminder());
        assertTrue(service.get("user-a", draft.id()).sponsorship());
        assertEquals("ANNOUNCEMENT_PUBLISHED", assertThrows(ApiException.class, () -> service.update("admin", draft.id(),
                new SaveRequest("修改", "正文", "info", null, null, false, false))).getCode());
        service.withdraw("admin", draft.id());
        service.update("admin", draft.id(), new SaveRequest("普通赞赏公告", "正文", "info", null, null, false, true));
        service.publish("admin", draft.id());
        assertFalse(service.get("user-a", draft.id()).dailyReminder());
        assertTrue(service.get("user-a", draft.id()).sponsorship());
        assertNull(service.list("user-a", 0, 20).dailyAnnouncement());
    }

    @Test void restrictedAnnouncementsRequireSuperAdministratorAndDeniedWritesLeaveStoredFlagsUntouched() {
        var ordinary = service.create("delegated-admin", new SaveRequest("普通公告", "正文", "info", null, null));
        for (boolean[] flags : new boolean[][] {{true, false}, {false, true}}) {
            var request = new SaveRequest("受限公告", "正文", "info", null, null, flags[0], flags[1]);
            ApiException create = assertThrows(ApiException.class, () -> service.create("delegated-admin", request));
            assertEquals("FORBIDDEN", create.getCode());
            assertEquals(403, create.getStatus().value());
            assertEquals("FORBIDDEN", assertThrows(ApiException.class,
                    () -> service.update("delegated-admin", ordinary.id(), request)).getCode());

            var restricted = service.create("admin", request);
            assertEquals("FORBIDDEN", assertThrows(ApiException.class,
                    () -> service.update("delegated-admin", restricted.id(),
                            new SaveRequest("试图清除受限类型", "正文", "info", null, null))).getCode());
            assertEquals("FORBIDDEN", assertThrows(ApiException.class,
                    () -> service.publish("delegated-admin", restricted.id())).getCode());
            assertFalse(jdbc.queryForObject("SELECT published FROM announcements WHERE id = ?", Boolean.class, restricted.id()));
            assertEquals(0L, jdbc.queryForObject("SELECT publication_version FROM announcements WHERE id = ?", Long.class, restricted.id()));
            assertEquals(flags[0], jdbc.queryForObject("SELECT daily_reminder FROM announcements WHERE id = ?", Boolean.class, restricted.id()));
            assertEquals(flags[1], jdbc.queryForObject("SELECT sponsorship FROM announcements WHERE id = ?", Boolean.class, restricted.id()));
            assertTrue(service.publish("admin", restricted.id()).published());
            service.withdraw("delegated-admin", restricted.id());
            assertEquals("FORBIDDEN", assertThrows(ApiException.class,
                    () -> service.publish("delegated-admin", restricted.id())).getCode());
        }
        service.update("delegated-admin", ordinary.id(), new SaveRequest("普通公告修订", "正文", "info", null, null));
        assertTrue(service.publish("delegated-admin", ordinary.id()).published());
        assertEquals("普通公告修订", service.get("user-a", ordinary.id()).title());
        assertEquals(3L, jdbc.queryForObject("SELECT COUNT(*) FROM announcements", Long.class));
    }

    @Test void concurrentPublishAndReadRequestsAreIdempotentAndDoNotLeakBetweenAccounts() throws Exception {
        var item = service.create("admin", new SaveRequest("并发公告", "正文", "info", null, null));
        var calls = new ArrayList<Callable<Void>>();
        for (int i = 0; i < 8; i++) calls.add(() -> { service.publish("admin", item.id()); return null; });
        parallel(calls);
        assertEquals(1L, jdbc.queryForObject("SELECT publication_version FROM announcements WHERE id = ?", Long.class, item.id()));
        calls.clear();
        for (int i = 0; i < 8; i++) calls.add(() -> { service.read("user-a", item.id()); return null; });
        parallel(calls);
        assertEquals(1L, jdbc.queryForObject("SELECT COUNT(*) FROM announcement_reads", Long.class));
        assertEquals(0, service.list("user-a", 0, 20).unreadCount());
        assertEquals(1, service.list("user-b", 0, 20).unreadCount());
    }

    private static void parallel(List<Callable<Void>> calls) throws Exception {
        try (var pool = Executors.newFixedThreadPool(8)) {
            for (var result : pool.invokeAll(calls)) result.get();
        }
    }
}
