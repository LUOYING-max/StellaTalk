package com.stellatalk.backend.feedback;

import static com.stellatalk.backend.feedback.FeedbackModels.*;

import com.stellatalk.backend.admin.AdminAccessService;
import com.stellatalk.backend.common.ApiException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FeedbackService {
    private static final String THREAD_VIEW = """
            SELECT t.*, u.username, COALESCE(p.display_name, u.username) AS display_name,
                m.body AS preview, m.sender_role AS last_sender_role,
                (SELECT COUNT(*) FROM feedback_messages unread WHERE unread.thread_id = t.id
                    AND unread.sender_role = 'admin' AND unread.sequence_no > t.user_read_sequence) AS unread_count
            FROM feedback_threads t JOIN users u ON u.id = t.user_id
            LEFT JOIN user_profiles p ON p.user_id = t.user_id
            JOIN feedback_messages m ON m.thread_id = t.id AND m.sequence_no = t.last_message_sequence
            """;
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final AdminAccessService administrators;

    public FeedbackService(JdbcTemplate jdbc, Clock clock, AdminAccessService administrators) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.administrators = administrators;
    }

    @Transactional(readOnly = true)
    public FeedbackPage list(String userId, int page, int size) {
        validatePage(page, size);
        long total = count("SELECT COUNT(*) FROM feedback_threads WHERE user_id = ?", userId);
        long unread = count("""
                SELECT COUNT(*) FROM feedback_messages m JOIN feedback_threads t ON t.id = m.thread_id
                WHERE t.user_id = ? AND m.sender_role = 'admin' AND m.sequence_no > t.user_read_sequence
                """, userId);
        List<FeedbackThread> items = jdbc.query(THREAD_VIEW + " WHERE t.user_id = ? ORDER BY t.updated_at DESC, t.id DESC LIMIT ? OFFSET ?",
                FeedbackService::threadView, userId, size, (long) page * size);
        return new FeedbackPage(items, total, page, size, totalPages(total, size), unread);
    }

    @Transactional(readOnly = true)
    public FeedbackDetail get(String userId, String id, int page, int size) {
        validatePage(page, size);
        return detail(ownedThread(userId, id), page, size);
    }

    @Transactional
    public FeedbackDetail create(String userId, MessageRequest request) {
        MessageRequest valid = validate(request);
        lockActor(userId);
        List<String> existing = jdbc.query("SELECT id FROM feedback_threads WHERE user_id = ? AND client_request_id = ?",
                (rs, row) -> rs.getString("id"), userId, valid.clientRequestId());
        if (!existing.isEmpty()) {
            requireSameRequest(existingMessage(userId, valid.clientRequestId()), existing.getFirst(), "user", valid.body());
            return detail(ownedThread(userId, existing.getFirst()), 0, 50);
        }
        if (!existingMessage(userId, valid.clientRequestId()).isEmpty()) throw idempotencyConflict();
        if (count("SELECT COUNT(*) FROM feedback_threads WHERE user_id = ?", userId) >= 200
                || count("SELECT COUNT(*) FROM feedback_threads WHERE user_id = ? AND created_at >= ?",
                        userId, timestamp(Instant.now(clock).minus(Duration.ofDays(1)))) >= 10) throw limit();
        checkUserMessageRate(userId);
        String id = UUID.randomUUID().toString();
        LocalDateTime now = timestamp(Instant.now(clock));
        jdbc.update("""
                INSERT INTO feedback_threads (id, user_id, client_request_id, last_message_sequence,
                    user_read_sequence, created_at, updated_at) VALUES (?, ?, ?, 1, 0, ?, ?)
                """, id, userId, valid.clientRequestId(), now, now);
        insertMessage(userId, id, 1, "user", valid, now);
        return detail(ownedThread(userId, id), 0, 50);
    }

    @Transactional
    public FeedbackMessage message(String userId, String id, MessageRequest request) {
        MessageRequest valid = validate(request);
        validateId(id);
        lockActor(userId);
        LockedThread thread = lockThread(id, userId);
        List<StoredMessage> duplicate = existingMessage(userId, valid.clientRequestId());
        if (!duplicate.isEmpty()) return requireSameRequest(duplicate, id, "user", valid.body());
        checkUserMessageRate(userId);
        return append(userId, thread, "user", valid);
    }

    @Transactional
    public void read(String userId, String id, ReadRequest request) {
        if (request == null || request.throughSequence() == null || request.throughSequence() < 0)
            throw invalid("请提供已阅读的消息序号。");
        LockedThread thread = lockThread(id, userId);
        // A rendered page can only acknowledge its observed sequence. New replies remain unread.
        long through = Math.min(request.throughSequence(), thread.lastSequence());
        jdbc.update("UPDATE feedback_threads SET user_read_sequence = GREATEST(user_read_sequence, ?) WHERE id = ? AND user_id = ?",
                through, id, userId);
    }

    @Transactional(readOnly = true)
    public FeedbackPage adminList(String actorId, int page, int size) {
        requireAdministrator(actorId);
        validatePage(page, size);
        long total = count("SELECT COUNT(*) FROM feedback_threads");
        List<FeedbackThread> items = jdbc.query(THREAD_VIEW + " ORDER BY t.updated_at DESC, t.id DESC LIMIT ? OFFSET ?",
                FeedbackService::threadView, size, (long) page * size);
        return new FeedbackPage(items, total, page, size, totalPages(total, size), 0);
    }

    @Transactional(readOnly = true)
    public FeedbackDetail adminGet(String actorId, String id, int page, int size) {
        requireAdministrator(actorId);
        validatePage(page, size);
        return detail(anyThread(id), page, size);
    }

    @Transactional
    public FeedbackMessage adminMessage(String actorId, String id, MessageRequest request) {
        requireAdministrator(actorId);
        MessageRequest valid = validate(request);
        validateId(id);
        lockActor(actorId);
        LockedThread thread = lockThread(id, null);
        List<StoredMessage> duplicate = existingMessage(actorId, valid.clientRequestId());
        if (!duplicate.isEmpty()) return requireSameRequest(duplicate, id, "admin", valid.body());
        return append(actorId, thread, "admin", valid);
    }

    private FeedbackMessage append(String actorId, LockedThread thread, String role, MessageRequest request) {
        if (thread.lastSequence() >= 1000) throw limit();
        LocalDateTime now = timestamp(Instant.now(clock));
        long next = thread.lastSequence() + 1;
        FeedbackMessage message = insertMessage(actorId, thread.id(), next, role, request, now);
        jdbc.update("UPDATE feedback_threads SET last_message_sequence = ?, updated_at = ? WHERE id = ?",
                next, now, thread.id());
        return message;
    }

    private FeedbackMessage insertMessage(String actorId, String threadId, long sequence, String role,
            MessageRequest request, LocalDateTime now) {
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                INSERT INTO feedback_messages (id, thread_id, sequence_no, actor_id, client_request_id,
                    sender_role, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, id, threadId, sequence, actorId, request.clientRequestId(), role, request.body(), now);
        return new FeedbackMessage(id, sequence, role, request.body(), now.toInstant(ZoneOffset.UTC));
    }

    private FeedbackDetail detail(FeedbackThread thread, int page, int size) {
        List<FeedbackMessage> messages = jdbc.query("""
                SELECT * FROM feedback_messages WHERE thread_id = ? ORDER BY sequence_no ASC LIMIT ? OFFSET ?
                """, FeedbackService::messageView, thread.id(), size, (long) page * size);
        return new FeedbackDetail(thread, messages, thread.messageCount(), page, size, totalPages(thread.messageCount(), size));
    }

    private FeedbackThread ownedThread(String userId, String id) {
        validateId(id);
        List<FeedbackThread> result = jdbc.query(THREAD_VIEW + " WHERE t.id = ? AND t.user_id = ?",
                FeedbackService::threadView, id, userId);
        if (result.isEmpty()) throw notFound();
        return result.getFirst();
    }

    private FeedbackThread anyThread(String id) {
        validateId(id);
        List<FeedbackThread> result = jdbc.query(THREAD_VIEW + " WHERE t.id = ?", FeedbackService::threadView, id);
        if (result.isEmpty()) throw notFound();
        return result.getFirst();
    }

    private LockedThread lockThread(String id, String userId) {
        validateId(id);
        String sql = "SELECT id, last_message_sequence FROM feedback_threads WHERE id = ?"
                + (userId == null ? "" : " AND user_id = ?") + " FOR UPDATE";
        Object[] params = userId == null ? new Object[] {id} : new Object[] {id, userId};
        List<LockedThread> rows = jdbc.query(sql,
                (rs, row) -> new LockedThread(rs.getString("id"), rs.getLong("last_message_sequence")), params);
        if (rows.isEmpty()) throw notFound();
        return rows.getFirst();
    }

    private void lockActor(String actorId) {
        // Serializes limits and request UUIDs per actor, even across different feedback threads.
        List<String> actors = jdbc.query("SELECT id FROM users WHERE id = ? FOR UPDATE", (rs, row) -> rs.getString("id"), actorId);
        if (actors.isEmpty()) throw notFound();
    }

    private void checkUserMessageRate(String userId) {
        if (count("SELECT COUNT(*) FROM feedback_messages WHERE actor_id = ? AND sender_role = 'user' AND created_at >= ?",
                userId, timestamp(Instant.now(clock).minus(Duration.ofHours(1)))) >= 120) throw limit();
    }

    private List<StoredMessage> existingMessage(String actorId, String requestId) {
        // A locking current read also sees a concurrent retry committed after an admin membership lookup
        // established a MySQL REPEATABLE READ snapshot earlier in the transaction.
        return jdbc.query("SELECT * FROM feedback_messages WHERE actor_id = ? AND client_request_id = ? FOR UPDATE",
                (rs, row) -> new StoredMessage(rs.getString("thread_id"), messageView(rs, row)), actorId, requestId);
    }

    private static FeedbackMessage requireSameRequest(List<StoredMessage> messages, String threadId, String role, String body) {
        if (messages.isEmpty()) throw idempotencyConflict();
        StoredMessage found = messages.getFirst();
        if (!found.threadId().equalsIgnoreCase(threadId) || !found.message().senderRole().equals(role) || !found.message().body().equals(body))
            throw idempotencyConflict();
        return found.message();
    }

    private void requireAdministrator(String actorId) {
        if (administrators.accessFor(actorId) == null)
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "当前操作不可用。");
    }

    static MessageRequest validate(MessageRequest request) {
        if (request == null || !isUuid(request.clientRequestId())) throw invalid("请提供有效的请求标识。");
        if (request.body() == null) throw invalid("请填写反馈内容。");
        String body = request.body().replace("\r\n", "\n").replace('\r', '\n').strip();
        if (body.isEmpty() || body.codePointCount(0, body.length()) > 4000
                || body.codePoints().anyMatch(c -> Character.isISOControl(c) && c != '\n' && c != '\t'))
            throw invalid("反馈内容不能为空，且最多 4000 个字符。");
        return new MessageRequest(request.clientRequestId().toLowerCase(java.util.Locale.ROOT), body);
    }

    private static void validatePage(int page, int size) {
        if (page < 0 || page > 100_000 || size < 1 || size > 100) throw invalid("分页参数无效。");
    }
    private static boolean isUuid(String value) {
        return value != null && value.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    }
    private static void validateId(String id) { if (!isUuid(id)) throw notFound(); }
    private long count(String sql, Object... params) {
        Long result = jdbc.queryForObject(sql, Long.class, params);
        return result == null ? 0 : result;
    }
    private static int totalPages(long total, int size) { return (int) ((total + size - 1) / size); }
    private static LocalDateTime timestamp(Instant value) {
        return LocalDateTime.ofInstant(value.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }
    private static Instant instant(ResultSet rs, String column) throws SQLException {
        LocalDateTime value = rs.getObject(column, LocalDateTime.class);
        return value == null ? null : value.toInstant(ZoneOffset.UTC);
    }
    private static FeedbackMessage messageView(ResultSet rs, int row) throws SQLException {
        return new FeedbackMessage(rs.getString("id"), rs.getLong("sequence_no"), rs.getString("sender_role"),
                rs.getString("body"), instant(rs, "created_at"));
    }
    private static FeedbackThread threadView(ResultSet rs, int row) throws SQLException {
        String role = rs.getString("last_sender_role");
        return new FeedbackThread(rs.getString("id"), rs.getString("user_id"), rs.getString("username"),
                rs.getString("display_name"), rs.getString("preview"), instant(rs, "created_at"),
                instant(rs, "updated_at"), role, rs.getLong("last_message_sequence"), rs.getLong("unread_count"), "user".equals(role));
    }
    private static ApiException invalid(String message) { return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", message); }
    private static ApiException notFound() { return new ApiException(HttpStatus.NOT_FOUND, "FEEDBACK_NOT_FOUND", "反馈不存在。"); }
    private static ApiException limit() { return new ApiException(HttpStatus.TOO_MANY_REQUESTS, "FEEDBACK_LIMIT", "反馈发送过于频繁或已达到数量上限，请稍后重试。"); }
    private static ApiException idempotencyConflict() { return new ApiException(HttpStatus.CONFLICT, "IDEMPOTENCY_CONFLICT", "该请求标识已用于其他内容，请重新发送。"); }
    private record LockedThread(String id, long lastSequence) { }
    private record StoredMessage(String threadId, FeedbackMessage message) { }
}
