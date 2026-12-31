package com.stellatalk.backend.agent;

import com.stellatalk.backend.common.ApiException;
import java.util.List;
import java.util.Optional;
import java.util.function.Supplier;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Repository
public class McpServerStore {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public McpServerStore(JdbcTemplate jdbc, PlatformTransactionManager manager) {
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(manager);
    }

    public record Server(String ownerId, String id, String name, String url, boolean enabled,
            String tokenCiphertext, long createdAt, long updatedAt) {
        McpModels.ServerView view() {
            return new McpModels.ServerView(id, name, url, enabled, tokenCiphertext != null, createdAt, updatedAt);
        }
    }

    public <T> T locked(String owner, Supplier<T> operation) {
        return transactions.execute(status -> {
            if (jdbc.queryForList("SELECT id FROM users WHERE id = ? FOR UPDATE", String.class, owner).isEmpty())
                throw new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "账号不存在。");
            return operation.get();
        });
    }

    public List<Server> list(String owner) {
        return jdbc.query("SELECT * FROM agent_mcp_servers WHERE owner_id = ? ORDER BY created_at, server_id",
                (row, index) -> new Server(row.getString("owner_id"), row.getString("server_id"),
                        row.getString("name"), row.getString("endpoint"), row.getBoolean("enabled"),
                        row.getString("token_ciphertext"), row.getLong("created_at"), row.getLong("updated_at")), owner);
    }

    public Optional<Server> find(String owner, String id) {
        return list(owner).stream().filter(server -> server.id().equals(id)).findFirst();
    }

    public void save(Server server) {
        jdbc.update("""
                INSERT INTO agent_mcp_servers (owner_id, server_id, name, endpoint, enabled, token_ciphertext, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE name=VALUES(name), endpoint=VALUES(endpoint), enabled=VALUES(enabled),
                    token_ciphertext=VALUES(token_ciphertext), updated_at=VALUES(updated_at)
                """, server.ownerId(), server.id(), server.name(), server.url(), server.enabled(),
                server.tokenCiphertext(), server.createdAt(), server.updatedAt());
    }

    public void delete(String owner, String id) {
        jdbc.update("DELETE FROM agent_mcp_servers WHERE owner_id = ? AND server_id = ?", owner, id);
    }
}
