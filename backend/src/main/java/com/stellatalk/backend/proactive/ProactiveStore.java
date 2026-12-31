package com.stellatalk.backend.proactive;

import com.stellatalk.backend.common.ApiException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import java.util.function.Supplier;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** All mutations lock the owner first: quotas, claims and publication are serialized across replicas. */
@Repository
public class ProactiveStore {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public ProactiveStore(JdbcTemplate jdbc, PlatformTransactionManager manager) {
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(manager);
    }

    <T> T locked(String owner, Supplier<T> operation) {
        return transactions.execute(status -> {
            if (jdbc.queryForList("SELECT id FROM users WHERE id = ? FOR UPDATE", String.class, owner).isEmpty())
                throw new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "账号不存在。");
            return operation.get();
        });
    }

    List<ProactiveState> list(String owner) {
        return jdbc.query("SELECT * FROM proactive_policies WHERE owner_id = ? ORDER BY conversation_id",
                this::policy, owner);
    }

    Optional<ProactiveState> find(String owner, String conversationId) {
        return jdbc.query("SELECT * FROM proactive_policies WHERE owner_id = ? AND conversation_id = ?",
                this::policy, owner, conversationId).stream().findFirst();
    }

    record Due(String owner, String conversationId) { }
    List<Due> due(long now) {
        return jdbc.query("""
                SELECT owner_id, conversation_id FROM proactive_policies
                WHERE enabled = TRUE AND next_check_at <= ? AND lease_until <= ?
                ORDER BY next_check_at LIMIT 40
                """, (row, index) -> new Due(row.getString(1), row.getString(2)), now, now);
    }

    void save(ProactiveState state) {
        jdbc.update("""
                INSERT INTO proactive_policies (owner_id, conversation_id, config_version, activity_revision,
                    enabled, ciphertext, next_check_at, last_user_message_at, busy_until, last_sent_at,
                    last_roll, last_outcome, last_checked_at, error_message, sent_local_date, sent_today,
                    last_manual_at, lease_id, lease_until, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE config_version=VALUES(config_version), activity_revision=VALUES(activity_revision),
                    enabled=VALUES(enabled), ciphertext=VALUES(ciphertext), next_check_at=VALUES(next_check_at),
                    last_user_message_at=VALUES(last_user_message_at), busy_until=VALUES(busy_until),
                    last_sent_at=VALUES(last_sent_at), last_roll=VALUES(last_roll), last_outcome=VALUES(last_outcome),
                    last_checked_at=VALUES(last_checked_at), error_message=VALUES(error_message),
                    sent_local_date=VALUES(sent_local_date), sent_today=VALUES(sent_today),
                    last_manual_at=VALUES(last_manual_at), lease_id=VALUES(lease_id), lease_until=VALUES(lease_until),
                    updated_at=VALUES(updated_at)
                """, state.owner, state.conversationId, state.version, state.activityRevision, state.enabled,
                state.ciphertext, state.nextCheckAt, state.lastUserMessageAt, state.busyUntil, state.lastSentAt,
                state.lastRoll, state.lastOutcome, state.lastCheckedAt, state.errorMessage, state.sentLocalDate,
                state.sentToday, state.lastManualAt, state.leaseId, state.leaseUntil, state.updatedAt);
    }

    void delete(String owner, String conversationId) {
        jdbc.update("DELETE FROM proactive_policies WHERE owner_id = ? AND conversation_id = ?", owner, conversationId);
    }

    boolean hasUnread(String owner, String conversationId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM proactive_inbox
                WHERE owner_id = ? AND conversation_id = ? AND read_at IS NULL)
                """, Boolean.class, owner, conversationId));
    }

    record InboxRow(String owner, String id, String conversationId, long createdAt, Long readAt, String ciphertext) { }
    List<InboxRow> inbox(String owner) {
        return jdbc.query("SELECT * FROM proactive_inbox WHERE owner_id = ? ORDER BY created_at, id LIMIT 100",
                (row, index) -> new InboxRow(row.getString("owner_id"), row.getString("id"),
                        row.getString("conversation_id"), row.getLong("created_at"),
                        row.getObject("read_at", Long.class), row.getString("ciphertext")), owner);
    }

    /** Read messages can be evicted; an unread message is never silently dropped to make room. */
    boolean makeInboxRoom(String owner) {
        Integer count = jdbc.queryForObject("SELECT count(*) FROM proactive_inbox WHERE owner_id = ?", Integer.class, owner);
        if (count == null || count < 100) return true;
        int removed = jdbc.update("DELETE FROM proactive_inbox WHERE owner_id = ? AND read_at IS NOT NULL ORDER BY created_at, id LIMIT 1", owner);
        return removed > 0;
    }

    void insertInbox(InboxRow row) {
        jdbc.update("INSERT INTO proactive_inbox (owner_id, id, conversation_id, created_at, read_at, ciphertext) VALUES (?, ?, ?, ?, ?, ?)",
                row.owner(), row.id(), row.conversationId(), row.createdAt(), row.readAt(), row.ciphertext());
    }

    void read(String owner, String id, long now) {
        jdbc.update("UPDATE proactive_inbox SET read_at = ? WHERE owner_id = ? AND id = ? AND read_at IS NULL", now, owner, id);
    }

    private ProactiveState policy(ResultSet row, int index) throws SQLException {
        ProactiveState state = new ProactiveState(row.getString("owner_id"), row.getString("conversation_id"));
        state.version = row.getLong("config_version");
        state.activityRevision = row.getLong("activity_revision");
        state.enabled = row.getBoolean("enabled");
        state.ciphertext = row.getString("ciphertext");
        state.nextCheckAt = row.getLong("next_check_at");
        state.lastUserMessageAt = row.getLong("last_user_message_at");
        state.busyUntil = row.getLong("busy_until");
        state.lastSentAt = row.getLong("last_sent_at");
        state.lastRoll = row.getObject("last_roll", Integer.class);
        state.lastOutcome = row.getString("last_outcome");
        state.lastCheckedAt = row.getLong("last_checked_at");
        state.errorMessage = row.getString("error_message");
        state.sentLocalDate = row.getString("sent_local_date");
        state.sentToday = row.getInt("sent_today");
        state.lastManualAt = row.getLong("last_manual_at");
        state.leaseId = row.getString("lease_id");
        state.leaseUntil = row.getLong("lease_until");
        state.updatedAt = row.getLong("updated_at");
        return state;
    }
}
