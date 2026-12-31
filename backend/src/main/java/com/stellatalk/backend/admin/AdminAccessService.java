package com.stellatalk.backend.admin;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.AdminProperties;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Configured super administrators are immutable; delegated access is checked against the database. */
@Service
public class AdminAccessService {
    private final AdminProperties properties;
    private final JdbcTemplate jdbc;
    private final PasswordEncoder passwords;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    public AdminAccessService(AdminProperties properties, JdbcTemplate jdbc, PasswordEncoder passwords, Clock clock) {
        this.properties = properties;
        this.jdbc = jdbc;
        this.passwords = passwords;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public Access accessFor(String userId) {
        if (userId == null || userId.isBlank()) return null;
        if (properties.isAdministrator(userId))
            return new Access("super_admin", properties.accessKeyHash(), AdminGrantService.hash(properties.accessKeyHash()));
        List<Access> result = jdbc.query("""
                SELECT access_key_hash, credential_version FROM admin_memberships WHERE user_id = ?
                """, (rs, row) -> new Access("admin", rs.getString("access_key_hash"),
                        rs.getString("credential_version")), userId);
        return result.isEmpty() ? null : result.getFirst();
    }

    public boolean isSuperAdministrator(String userId) {
        return properties.isAdministrator(userId);
    }

    public void requireSuperAdministrator(String userId) {
        if (!isSuperAdministrator(userId))
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "只有超级管理员可以管理管理员权限。");
    }

    public String userRole(String userId, boolean delegated) {
        return isSuperAdministrator(userId) ? "super_admin" : delegated ? "admin" : "user";
    }

    @Transactional
    public GrantedAdministrator grant(String actorId, String targetId) {
        requireSuperAdministrator(actorId);
        requireMutableTarget(targetId);
        Target target = target(targetId);
        requireMutableTarget(target.id());
        if (!target.verified())
            throw new ApiException(HttpStatus.CONFLICT, "ADMIN_EMAIL_UNVERIFIED", "请先让该用户完成邮箱验证。");
        Long existing = jdbc.queryForObject("SELECT COUNT(*) FROM admin_memberships WHERE user_id = ?", Long.class, target.id());
        if (existing != null && existing > 0)
            throw new ApiException(HttpStatus.CONFLICT, "ADMIN_ALREADY_ASSIGNED", "该用户已经是管理员。");
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String accessKey = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        jdbc.update("""
                INSERT INTO admin_memberships (user_id, access_key_hash, credential_version, granted_by, granted_at)
                VALUES (?, ?, ?, ?, ?)
                """, target.id(), passwords.encode(accessKey), UUID.randomUUID().toString(), actorId,
                Timestamp.from(Instant.now(clock)));
        return new GrantedAdministrator(accessKey,
                new AdminService.Administrator(target.id(), target.username(), target.displayName(), "admin"));
    }

    @Transactional
    public void revoke(String actorId, String targetId) {
        requireSuperAdministrator(actorId);
        requireMutableTarget(targetId);
        Target target = target(targetId);
        requireMutableTarget(target.id());
        jdbc.update("DELETE FROM admin_memberships WHERE user_id = ?", target.id());
    }

    private void requireMutableTarget(String targetId) {
        if (targetId == null || targetId.isBlank() || targetId.length() > 36
                || targetId.codePoints().anyMatch(Character::isISOControl))
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "用户标识无效。");
        if (isSuperAdministrator(targetId))
            throw new ApiException(HttpStatus.FORBIDDEN, "SUPER_ADMIN_IMMUTABLE", "不能在后台更改超级管理员权限。");
    }

    private Target target(String targetId) {
        // The user row also serializes grant/revoke races without changing their account or login sessions.
        List<Target> result = jdbc.query("""
                SELECT u.id, u.username, COALESCE(p.display_name, u.username) AS display_name,
                       u.email_verified_at
                FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id WHERE u.id = ? FOR UPDATE
                """, (rs, row) -> new Target(rs.getString("id"), rs.getString("username"),
                        rs.getString("display_name"), rs.getObject("email_verified_at") != null), targetId);
        if (result.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "该用户不存在。");
        return result.getFirst();
    }

    public record Access(String role, String accessKeyHash, String credentialVersion) { }
    public record GrantedAdministrator(String accessKey, AdminService.Administrator administrator) {
        @Override public String toString() {
            return "GrantedAdministrator[accessKey=[REDACTED], administrator=" + administrator + "]";
        }
    }
    private record Target(String id, String username, String displayName, boolean verified) { }
}
