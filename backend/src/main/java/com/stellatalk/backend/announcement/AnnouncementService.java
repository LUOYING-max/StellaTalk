package com.stellatalk.backend.announcement;

import static com.stellatalk.backend.announcement.AnnouncementModels.*;

import com.stellatalk.backend.admin.AdminAccessService;
import com.stellatalk.backend.common.ApiException;
import java.net.URI;
import java.net.URISyntaxException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AnnouncementService {
    private static final String USER_JOIN = """
            FROM announcements a LEFT JOIN announcement_reads r
            ON r.announcement_id = a.id AND r.user_id = ? AND r.publication_version = a.publication_version
            """;
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final AdminAccessService adminAccess;

    public AnnouncementService(JdbcTemplate jdbc, Clock clock, AdminAccessService adminAccess) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.adminAccess = adminAccess;
    }

    @Transactional(readOnly = true)
    public AnnouncementPage list(String userId, int page, int size) {
        validatePage(page, size);
        long total = count("SELECT COUNT(*) FROM announcements WHERE published = TRUE");
        long unread = count("SELECT COUNT(*) " + USER_JOIN + " WHERE a.published = TRUE AND r.read_at IS NULL", userId);
        List<Announcement> items = jdbc.query("SELECT a.*, r.read_at " + USER_JOIN
                + " WHERE a.published = TRUE ORDER BY a.published_at DESC, a.id DESC LIMIT ? OFFSET ?",
                AnnouncementService::userView, userId, size, (long) page * size);
        List<Announcement> daily = jdbc.query("SELECT a.*, r.read_at " + USER_JOIN
                + " WHERE a.published = TRUE AND a.daily_reminder = TRUE ORDER BY a.published_at DESC, a.id DESC LIMIT 1",
                AnnouncementService::userView, userId);
        return new AnnouncementPage(items, total, page, size, totalPages(total, size), unread,
                daily.isEmpty() ? null : daily.getFirst());
    }

    @Transactional(readOnly = true)
    public Announcement get(String userId, String id) {
        validateId(id);
        List<Announcement> items = jdbc.query("SELECT a.*, r.read_at " + USER_JOIN
                + " WHERE a.id = ? AND a.published = TRUE", AnnouncementService::userView, userId, id);
        if (items.isEmpty()) throw notFound();
        return items.getFirst();
    }

    @Transactional
    public void read(String userId, String id) {
        read(userId, id, null);
    }

    @Transactional
    public void read(String userId, String id, Long publicationVersion) {
        if (publicationVersion != null && publicationVersion < 1) throw invalid("公告版本无效，请刷新后重试。");
        LockedAnnouncement current = lock(id);
        if (!current.view().published()) throw notFound();
        if (publicationVersion != null && publicationVersion != current.publicationVersion())
            throw new ApiException(HttpStatus.CONFLICT, "ANNOUNCEMENT_UPDATED", "公告内容已更新，请刷新并阅读最新公告。");
        jdbc.update("""
                INSERT INTO announcement_reads (user_id, announcement_id, publication_version, read_at)
                VALUES (?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE
                    read_at = IF(announcement_reads.publication_version = VALUES(publication_version),
                        announcement_reads.read_at, VALUES(read_at)),
                    publication_version = VALUES(publication_version)
                """, userId, id, current.publicationVersion(), Timestamp.from(Instant.now(clock)));
    }

    @Transactional
    public void readAll(String userId) {
        jdbc.update("""
                INSERT INTO announcement_reads (user_id, announcement_id, publication_version, read_at)
                SELECT ?, a.id, a.publication_version, ? FROM announcements a WHERE a.published = TRUE
                ON DUPLICATE KEY UPDATE
                    read_at = IF(announcement_reads.publication_version = VALUES(publication_version),
                        announcement_reads.read_at, VALUES(read_at)),
                    publication_version = VALUES(publication_version)
                """, userId, Timestamp.from(Instant.now(clock)));
    }

    @Transactional(readOnly = true)
    public AdminPage adminList(int page, int size) {
        validatePage(page, size);
        long total = count("SELECT COUNT(*) FROM announcements");
        List<AdminAnnouncement> items = jdbc.query("""
                SELECT * FROM announcements ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
                """, AnnouncementService::adminView, size, (long) page * size);
        return new AdminPage(items, total, page, size, totalPages(total, size));
    }

    @Transactional
    public AdminAnnouncement create(String actorId, SaveRequest request) {
        SaveRequest normalized = validate(request);
        requireRestrictedAnnouncementAccess(actorId, normalized.dailyReminder() || normalized.sponsorship());
        String id = UUID.randomUUID().toString();
        Timestamp now = Timestamp.from(Instant.now(clock));
        jdbc.update("""
                INSERT INTO announcements (id, title, content, level, action_label, action_url,
                    daily_reminder, sponsorship, published, publication_version, published_at,
                    created_at, updated_at, created_by, updated_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, FALSE, 0, NULL, ?, ?, ?, ?)
                """, id, normalized.title(), normalized.content(), normalized.level(), normalized.actionLabel(),
                normalized.actionUrl(), normalized.dailyReminder(), normalized.sponsorship(), now, now, actorId, actorId);
        return adminGet(id);
    }

    @Transactional
    public AdminAnnouncement update(String actorId, String id, SaveRequest request) {
        SaveRequest normalized = validate(request);
        LockedAnnouncement current = lock(id);
        // Include the stored type so clearing both request flags cannot bypass restricted-draft ownership.
        requireRestrictedAnnouncementAccess(actorId, current.view().dailyReminder() || current.view().sponsorship()
                || normalized.dailyReminder() || normalized.sponsorship());
        if (current.view().published())
            throw new ApiException(HttpStatus.CONFLICT, "ANNOUNCEMENT_PUBLISHED", "请先撤下公告再修改内容。");
        jdbc.update("""
                UPDATE announcements SET title = ?, content = ?, level = ?, action_label = ?, action_url = ?,
                    daily_reminder = ?, sponsorship = ?, updated_at = ?, updated_by = ? WHERE id = ?
                """, normalized.title(), normalized.content(), normalized.level(), normalized.actionLabel(),
                normalized.actionUrl(), normalized.dailyReminder(), normalized.sponsorship(),
                Timestamp.from(Instant.now(clock)), actorId, id);
        return adminGet(id);
    }

    @Transactional
    public AdminAnnouncement publish(String actorId, String id) {
        LockedAnnouncement current = lock(id);
        requireRestrictedAnnouncementAccess(actorId, current.view().dailyReminder() || current.view().sponsorship());
        if (current.view().published()) return current.view();
        Timestamp now = Timestamp.from(Instant.now(clock));
        // A publication revision invalidates old receipts even when republished in the same millisecond.
        jdbc.update("""
                UPDATE announcements SET published = TRUE, publication_version = publication_version + 1,
                    published_at = ?, updated_at = ?, updated_by = ? WHERE id = ?
                """, now, now, actorId, id);
        return adminGet(id);
    }

    @Transactional
    public AdminAnnouncement withdraw(String actorId, String id) {
        LockedAnnouncement current = lock(id);
        if (!current.view().published()) return current.view();
        jdbc.update("""
                UPDATE announcements SET published = FALSE, updated_at = ?, updated_by = ? WHERE id = ?
                """, Timestamp.from(Instant.now(clock)), actorId, id);
        return adminGet(id);
    }

    private AdminAnnouncement adminGet(String id) {
        List<AdminAnnouncement> rows = jdbc.query("SELECT * FROM announcements WHERE id = ?",
                AnnouncementService::adminView, id);
        if (rows.isEmpty()) throw notFound();
        return rows.getFirst();
    }

    private void requireRestrictedAnnouncementAccess(String actorId, boolean restricted) {
        if (restricted && !adminAccess.isSuperAdministrator(actorId))
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "只有超级管理员可以创建、修改或发布常驻公告和赞赏公告。");
    }

    private LockedAnnouncement lock(String id) {
        validateId(id);
        List<LockedAnnouncement> rows = jdbc.query("SELECT * FROM announcements WHERE id = ? FOR UPDATE",
                (rs, row) -> new LockedAnnouncement(adminView(rs, row), rs.getLong("publication_version")), id);
        if (rows.isEmpty()) throw notFound();
        return rows.getFirst();
    }

    static SaveRequest validate(SaveRequest request) {
        if (request == null) throw invalid("请填写公告内容。");
        String title = requiredText(request.title(), 100, false, "公告标题");
        String content = requiredText(request.content(), 10_000, true, "公告正文");
        if (request.level() == null || !List.of("info", "important").contains(request.level()))
            throw invalid("公告级别无效。");
        String label = optional(request.actionLabel());
        String url = optional(request.actionUrl());
        if ((label == null) != (url == null)) throw invalid("请同时填写按钮文字和 HTTPS 链接，或同时留空。");
        if (label != null) {
            label = requiredText(label, 30, false, "按钮文字");
            if (url.length() > 2048 || url.codePoints().anyMatch(c -> Character.isISOControl(c) || Character.isWhitespace(c)))
                throw invalid("公告链接必须是有效的 HTTPS 地址。");
            try {
                URI parsed = new URI(url);
                if (!"https".equalsIgnoreCase(parsed.getScheme()) || parsed.getHost() == null
                        || parsed.getRawUserInfo() != null || parsed.getPort() == 0 || parsed.getPort() > 65535)
                    throw invalid("公告链接必须是有效的 HTTPS 地址，且不能包含账号密码。");
            } catch (URISyntaxException exception) {
                throw invalid("公告链接必须是有效的 HTTPS 地址。");
            }
        }
        return new SaveRequest(title, content, request.level(), label, url, request.dailyReminder(), request.sponsorship());
    }

    private static String requiredText(String value, int max, boolean multiline, String label) {
        if (value == null) throw invalid("请填写" + label + "。");
        String text = value.replace("\r\n", "\n").replace('\r', '\n').strip();
        if (text.isEmpty() || text.codePointCount(0, text.length()) > max
                || text.codePoints().anyMatch(c -> Character.isISOControl(c) && !(multiline && (c == '\n' || c == '\t'))))
            throw invalid(label + "不能为空，且最多 " + max + " 个字符。");
        return text;
    }

    private static String optional(String text) { return text == null || text.isBlank() ? null : text.strip(); }
    private static void validateId(String id) {
        if (id == null || !id.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
            throw notFound();
    }
    private static void validatePage(int page, int size) {
        if (page < 0 || page > 100_000 || size < 1 || size > 100) throw invalid("分页参数无效。");
    }
    private long count(String sql, Object... params) {
        Long result = jdbc.queryForObject(sql, Long.class, params);
        return result == null ? 0 : result;
    }
    private static int totalPages(long total, int size) { return (int) Math.ceil((double) total / size); }
    private static Instant instant(ResultSet rs, String column) throws SQLException {
        LocalDateTime value = rs.getObject(column, LocalDateTime.class);
        return value == null ? null : value.toInstant(ZoneOffset.UTC);
    }
    private static AdminAnnouncement adminView(ResultSet rs, int row) throws SQLException {
        return new AdminAnnouncement(rs.getString("id"), rs.getString("title"), rs.getString("content"),
                rs.getString("level"), rs.getString("action_label"), rs.getString("action_url"), rs.getBoolean("published"),
                instant(rs, "published_at"), instant(rs, "created_at"), instant(rs, "updated_at"),
                rs.getBoolean("daily_reminder"), rs.getBoolean("sponsorship"));
    }
    private static Announcement userView(ResultSet rs, int row) throws SQLException {
        return new Announcement(rs.getString("id"), rs.getString("title"), rs.getString("content"),
                rs.getString("level"), rs.getString("action_label"), rs.getString("action_url"),
                instant(rs, "published_at"), instant(rs, "read_at"), rs.getLong("publication_version"),
                rs.getBoolean("daily_reminder"), rs.getBoolean("sponsorship"));
    }
    private static ApiException notFound() { return new ApiException(HttpStatus.NOT_FOUND, "ANNOUNCEMENT_NOT_FOUND", "公告不存在或已撤下。"); }
    private static ApiException invalid(String message) { return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", message); }
    private record LockedAnnouncement(AdminAnnouncement view, long publicationVersion) { }
}
