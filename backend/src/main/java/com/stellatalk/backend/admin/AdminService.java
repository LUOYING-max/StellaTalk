package com.stellatalk.backend.admin;

import com.stellatalk.backend.activity.UserActivityService;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.ReleaseProperties;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AdminService {
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final ReleaseProperties release;
    private final AdminAccessService access;
    private final Instant startedAt;

    public AdminService(JdbcTemplate jdbc, Clock clock, ReleaseProperties release, AdminAccessService access) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.release = release;
        this.access = access;
        this.startedAt = Instant.now(clock);
    }

    @Transactional(readOnly = true)
    public Administrator me(String userId) {
        AdminAccessService.Access administrator = access.accessFor(userId);
        if (administrator == null)
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "当前账号不能进入管理员后台。");
        List<Administrator> result = jdbc.query("""
                SELECT u.id, u.username, COALESCE(p.display_name, u.username) AS display_name
                FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id WHERE u.id = ?
                """, (rs, row) -> new Administrator(rs.getString("id"), rs.getString("username"),
                        rs.getString("display_name"), administrator.role()), userId);
        if (result.isEmpty()) throw new ApiException(HttpStatus.UNAUTHORIZED, "SESSION_EXPIRED", "请登录后继续。");
        return result.getFirst();
    }

    @Transactional(readOnly = true)
    public Overview overview(int days) {
        if (days != 7 && days != 30) throw invalid("统计范围仅支持 7 天或 30 天。");
        Instant now = Instant.now(clock);
        LocalDate today = now.atZone(UserActivityService.REPORTING_ZONE).toLocalDate();
        LocalDate firstDay = today.minusDays(days - 1L);
        Timestamp start = timestamp(today);
        Timestamp end = timestamp(today.plusDays(1));
        long total = count("SELECT COUNT(*) FROM users");
        long verified = count("SELECT COUNT(*) FROM users WHERE email_verified_at IS NOT NULL");
        long registeredToday = count("SELECT COUNT(*) FROM users WHERE created_at >= ? AND created_at < ?", start, end);
        long activeToday = activeSince(today, today);
        long active7d = activeSince(today.minusDays(6), today);
        long active30d = activeSince(today.minusDays(29), today);
        long activeSessions = count("SELECT COUNT(*) FROM auth_sessions WHERE revoked_at IS NULL AND expires_at > ?",
                Timestamp.from(now));

        Map<LocalDate, Long> registrations = new HashMap<>();
        jdbc.query("""
                SELECT DATE(DATE_ADD(created_at, INTERVAL 8 HOUR)) AS report_date, COUNT(*) AS count
                FROM users WHERE created_at >= ? AND created_at < ? GROUP BY report_date
                """, (org.springframework.jdbc.core.RowCallbackHandler) rs -> registrations.put(
                        rs.getObject("report_date", LocalDate.class), rs.getLong("count")), timestamp(firstDay), end);
        Map<LocalDate, Long> activity = new HashMap<>();
        jdbc.query("""
                SELECT activity_date AS report_date, COUNT(*) AS count
                FROM user_activity_daily WHERE activity_date >= ? AND activity_date <= ? GROUP BY activity_date
                """, (org.springframework.jdbc.core.RowCallbackHandler) rs -> activity.put(
                        rs.getObject("report_date", LocalDate.class), rs.getLong("count")), firstDay, today);
        List<DailyMetric> series = IntStream.range(0, days).mapToObj(index -> {
            LocalDate date = firstDay.plusDays(index);
            return new DailyMetric(date.toString(), registrations.getOrDefault(date, 0L), activity.getOrDefault(date, 0L));
        }).toList();
        RuntimeStatus runtime = new RuntimeStatus("running", release.version(), startedAt,
                Math.max(0, Duration.between(startedAt, now).getSeconds()));
        return new Overview(now, UserActivityService.REPORTING_ZONE.getId(), total, registeredToday, activeToday,
                active7d, active30d, verified, Math.max(0, total - verified), activeSessions, series, runtime);
    }

    @Transactional(readOnly = true)
    public UserPage users(String query, String verification, int page, int size) {
        if (page < 0 || page > 100_000 || size < 1 || size > 100) throw invalid("分页参数无效。");
        if (!List.of("all", "verified", "pending").contains(verification)) throw invalid("用户筛选条件无效。");
        String normalized = query == null ? "" : query.trim();
        if (normalized.length() > 80 || normalized.codePoints().anyMatch(Character::isISOControl))
            throw invalid("搜索内容最多 80 个字符，且不能包含控制字符。");
        String where = " WHERE 1 = 1";
        java.util.ArrayList<Object> params = new java.util.ArrayList<>();
        if (!normalized.isEmpty()) {
            where += " AND (u.username LIKE ? ESCAPE '!' OR u.email LIKE ? ESCAPE '!' OR p.display_name LIKE ? ESCAPE '!')";
            String pattern = "%" + normalized.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
            params.addAll(List.of(pattern, pattern, pattern));
        }
        if (verification.equals("verified")) where += " AND u.email_verified_at IS NOT NULL";
        else if (verification.equals("pending")) where += " AND u.email_verified_at IS NULL";
        String from = " FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id"
                + " LEFT JOIN admin_memberships m ON m.user_id = u.id";
        long total = count("SELECT COUNT(*)" + from + where, params.toArray());
        params.add(size);
        params.add((long) page * size);
        List<AdminUser> items = jdbc.query("""
                SELECT u.id, u.username, u.email, u.email_verified_at, u.created_at,
                COALESCE(p.display_name, u.username) AS display_name, m.user_id AS administrator_user_id,
                (SELECT MAX(a.last_seen_at) FROM user_activity_daily a WHERE a.user_id = u.id) AS last_active_at
                """ + from + where + " ORDER BY u.created_at DESC, u.id DESC LIMIT ? OFFSET ?",
                (rs, row) -> new AdminUser(rs.getString("id"), rs.getString("username"), rs.getString("display_name"),
                        rs.getString("email"), rs.getObject("email_verified_at") != null,
                        instant(rs.getObject("created_at", java.time.LocalDateTime.class)),
                        instant(rs.getObject("last_active_at", java.time.LocalDateTime.class)),
                        access.userRole(rs.getString("id"), rs.getString("administrator_user_id") != null)), params.toArray());
        return new UserPage(items, total, page, size, (int) Math.ceil((double) total / size));
    }

    private long activeSince(LocalDate first, LocalDate last) {
        return count("SELECT COUNT(DISTINCT user_id) FROM user_activity_daily WHERE activity_date >= ? AND activity_date <= ?",
                first, last);
    }

    private long count(String sql, Object... params) {
        Long count = jdbc.queryForObject(sql, Long.class, params);
        return count == null ? 0 : count;
    }

    private static Timestamp timestamp(LocalDate day) {
        return Timestamp.from(day.atStartOfDay(UserActivityService.REPORTING_ZONE).toInstant());
    }

    private static Instant instant(java.time.LocalDateTime value) {
        return value == null ? null : value.toInstant(ZoneOffset.UTC);
    }

    private static ApiException invalid(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", message);
    }

    public record Administrator(String id, String username, String displayName, String role) { }
    public record DailyMetric(String date, long registered, long active) { }
    public record RuntimeStatus(String status, String version, Instant startedAt, long uptimeSeconds) { }
    public record Overview(Instant generatedAt, String timezone, long totalUsers, long newUsersToday,
            long activeUsersToday, long activeUsers7d, long activeUsers30d, long verifiedUsers,
            long pendingVerificationUsers, long activeSessions, List<DailyMetric> series, RuntimeStatus runtime) { }
    public record AdminUser(String id, String username, String displayName, String email, boolean emailVerified,
            Instant createdAt, Instant lastActiveAt, String role) { }
    public record UserPage(List<AdminUser> items, long total, int page, int size, int totalPages) { }
}
