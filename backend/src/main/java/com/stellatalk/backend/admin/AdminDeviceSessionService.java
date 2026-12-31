package com.stellatalk.backend.admin;

import com.stellatalk.backend.auth.AuthSessionEntity;
import com.stellatalk.backend.auth.AuthSessionRepository;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.AuthProperties;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** A device credential has no time expiry; only its SHA-256 digest is stored on the server. */
@Service
public class AdminDeviceSessionService {
    static final int MAX_DEVICES_PER_USER = 20;
    private final JdbcTemplate jdbc;
    private final AdminAccessService access;
    private final AdminGrantService grants;
    private final AuthSessionRepository sessions;
    private final AuthProperties auth;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    public AdminDeviceSessionService(JdbcTemplate jdbc, AdminAccessService access, AdminGrantService grants,
            AuthSessionRepository sessions, AuthProperties auth, Clock clock) {
        this.jdbc = jdbc;
        this.access = access;
        this.grants = grants;
        this.sessions = sessions;
        this.auth = auth;
        this.clock = clock;
    }

    @Transactional
    public DeviceCredential remember(String userId, String authorization, String grantToken) {
        // Password resets and administrator changes lock the same user row. Acquire it
        // before checking credentials or counting devices, and before any device lock.
        String accountVersion = accountVersion(userId);
        if (accountVersion == null || !grants.isValid(userId, authorization, grantToken)) throw invalid();
        String bearer = AdminGrantService.bearer(authorization);
        AdminAccessService.Access administrator = access.accessFor(userId);
        AuthSessionEntity login = bearer == null ? null : sessions
                .findByTokenHashAndRevokedAtIsNullAndExpiresAtAfter(AdminGrantService.hash(bearer), Instant.now(clock))
                .filter(value -> userId.equals(value.getUserId())).orElse(null);
        if (login == null || administrator == null) throw invalid();
        String bearerHash = AdminGrantService.hash(bearer);
        jdbc.update("DELETE FROM admin_device_sessions WHERE user_id = ? AND bearer_hash = ?", userId, bearerHash);
        Long count = jdbc.queryForObject("SELECT COUNT(*) FROM admin_device_sessions WHERE user_id = ?", Long.class, userId);
        if (count != null && count >= MAX_DEVICES_PER_USER)
            throw new ApiException(HttpStatus.CONFLICT, "ADMIN_DEVICE_LIMIT", "已保存的后台设备过多，请先退出不再使用的设备。");
        String token = randomToken();
        jdbc.update("""
                INSERT INTO admin_device_sessions
                    (token_hash, user_id, auth_session_id, bearer_hash, administrator_role,
                     credential_version, account_version, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, AdminGrantService.hash(token), userId, login.getId(), bearerHash, administrator.role(),
                administrator.credentialVersion(), accountVersion, Timestamp.from(Instant.now(clock)));
        return new DeviceCredential(bearer, token);
    }

    @Transactional
    public Resumed resume(String token, String authorization) {
        // Discover the owner without a device lock, then lock user -> device in the
        // same order as remember. Recheck the device after waiting for the user lock.
        Device owner = device(token, false);
        String accountVersion = accountVersion(owner.userId());
        Device device = device(token, true);
        AdminAccessService.Access administrator = access.accessFor(device.userId());
        if (!owner.userId().equals(device.userId()) || administrator == null || !administrator.role().equals(device.role())
                || !administrator.credentialVersion().equals(device.credentialVersion())
                || !device.accountVersion().equals(accountVersion)) throw invalid();
        Instant now = Instant.now(clock);
        AuthSessionEntity previous = sessions.findById(device.sessionId()).orElse(null);
        // Explicit ordinary-session revocation must not be undone by a remembered credential.
        if (previous != null && (previous.getRevokedAt() != null
                || !device.userId().equals(previous.getUserId())
                || !device.bearerHash().equals(previous.getTokenHash()))) throw invalid();
        String bearer = AdminGrantService.bearer(authorization);
        boolean reuse = bearer != null && AdminGrantService.hash(bearer).equals(device.bearerHash())
                && previous != null && previous.getExpiresAt().isAfter(now)
                && device.userId().equals(previous.getUserId());
        if (!reuse) {
            if (previous != null && previous.getRevokedAt() == null) {
                previous.revoke(now);
                sessions.save(previous);
            }
            bearer = randomToken();
            var replacement = new AuthSessionEntity(UUID.randomUUID().toString(), device.userId(),
                    AdminGrantService.hash(bearer), now, now.plus(auth.sessionTtl()));
            sessions.save(replacement);
            jdbc.update("UPDATE admin_device_sessions SET auth_session_id = ?, bearer_hash = ? WHERE token_hash = ?",
                    replacement.getId(), replacement.getTokenHash(), device.tokenHash());
        }
        AdminGrantService.IssuedGrant grant = grants.issueVerified(device.userId(), "Bearer " + bearer, administrator);
        return new Resumed(device.userId(), bearer, grant.grantToken(), grant.expiresAt(), token);
    }

    /** Works even after the ordinary Bearer or the 30-minute grant has expired. */
    @Transactional
    public void logout(String token) {
        if (!validToken(token)) return;
        List<Device> devices = find(AdminGrantService.hash(token), true);
        if (devices.isEmpty()) return;
        Device device = devices.getFirst();
        jdbc.update("DELETE FROM admin_device_sessions WHERE token_hash = ?", device.tokenHash());
        sessions.findById(device.sessionId()).filter(value -> device.userId().equals(value.getUserId()))
                .filter(value -> value.getRevokedAt() == null).ifPresent(value -> {
                    value.revoke(Instant.now(clock));
                    sessions.save(value);
                });
    }

    /** The legacy lock operation must continue preserving the caller's ordinary account session. */
    @Transactional
    public void forget(String userId, String authorization) {
        String bearer = AdminGrantService.bearer(authorization);
        if (bearer != null)
            jdbc.update("DELETE FROM admin_device_sessions WHERE user_id = ? AND bearer_hash = ?",
                    userId, AdminGrantService.hash(bearer));
    }

    private Device device(String token, boolean lock) {
        if (!validToken(token)) throw invalid();
        List<Device> found = find(AdminGrantService.hash(token), lock);
        if (found.isEmpty()) throw invalid();
        return found.getFirst();
    }

    private List<Device> find(String hash, boolean lock) {
        return jdbc.query("""
                SELECT token_hash, user_id, auth_session_id, bearer_hash, administrator_role,
                       credential_version, account_version FROM admin_device_sessions WHERE token_hash = ?
                """ + (lock ? " FOR UPDATE" : ""), (rs, row) -> new Device(rs.getString("token_hash"), rs.getString("user_id"),
                rs.getString("auth_session_id"), rs.getString("bearer_hash"), rs.getString("administrator_role"),
                rs.getString("credential_version"), rs.getString("account_version")), hash);
    }

    private String accountVersion(String userId) {
        List<String> versions = jdbc.query("SELECT password_hash, email_verified_at FROM users WHERE id = ? FOR UPDATE",
                (rs, row) -> rs.getObject("email_verified_at") == null ? null
                        : AdminGrantService.hash(rs.getString("password_hash")), userId);
        return versions.isEmpty() ? null : versions.getFirst();
    }

    private String randomToken() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
    private static boolean validToken(String value) {
        return value != null && value.matches("[A-Za-z0-9_-]{43}");
    }
    private static ApiException invalid() {
        return new ApiException(HttpStatus.FORBIDDEN, "ADMIN_DEVICE_SESSION_INVALID", "后台登录状态已失效，请重新验证账号与密钥。");
    }

    private record Device(String tokenHash, String userId, String sessionId, String bearerHash,
                          String role, String credentialVersion, String accountVersion) { }
    public record DeviceCredential(String accessToken, String refreshToken) {
        @Override public String toString() { return "DeviceCredential[accessToken=[REDACTED], refreshToken=[REDACTED]]"; }
    }
    public record Resumed(String userId, String accessToken, String grantToken, Instant expiresAt, String refreshToken) {
        @Override public String toString() { return "Resumed[userId=" + userId + ", credentials=[REDACTED]]"; }
    }
}
