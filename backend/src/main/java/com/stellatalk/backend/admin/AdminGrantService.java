package com.stellatalk.backend.admin;

import com.stellatalk.backend.common.ApiException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;

/** A separate, short-lived permission layer. It never changes the account login session. */
public class AdminGrantService {
    static final Duration GRANT_TTL = Duration.ofMinutes(30);
    static final int MAX_GRANTS = 1000;
    private final AdminAccessService access;
    private final PasswordEncoder passwords;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();
    private final ConcurrentHashMap<String, Grant> grants = new ConcurrentHashMap<>();
    private final Object issuanceLock = new Object();

    public AdminGrantService(AdminAccessService access, PasswordEncoder passwords, Clock clock) {
        this.access = access;
        this.passwords = passwords;
        this.clock = clock;
    }

    public IssuedGrant unlock(String userId, String authorization, String key) {
        String bearer = bearer(authorization);
        AdminAccessService.Access administrator = access.accessFor(userId);
        if (administrator == null || bearer == null)
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "当前账号不能进入管理员后台。");
        String configured = administrator.accessKeyHash();
        if (!configured.matches("\\$2[aby]\\$[0-9]{2}\\$[./A-Za-z0-9]{53}"))
            throw new ApiException(HttpStatus.FORBIDDEN, "ADMIN_ACCESS_UNAVAILABLE", "管理员密钥尚未配置。");
        // Pasted keys commonly carry a trailing newline or surrounding spaces.
        String submitted = key == null ? null : key.strip();
        boolean matches = false;
        if (submitted != null && !submitted.isEmpty() && submitted.getBytes(StandardCharsets.UTF_8).length <= 72) {
            try {
                matches = passwords.matches(submitted, configured);
            } catch (IllegalArgumentException exception) {
                // A malformed server hash must fail closed without exposing it or its diagnostic.
            }
        }
        if (!matches) throw new ApiException(HttpStatus.FORBIDDEN, "ADMIN_KEY_INVALID", "管理员密钥无效。");
        return issueVerified(userId, authorization, administrator);
    }

    /** Only another server-verified administrator credential may bypass entering the key again. */
    IssuedGrant issueVerified(String userId, String authorization, AdminAccessService.Access administrator) {
        String bearer = bearer(authorization);
        if (bearer == null || administrator == null)
            throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "当前账号不能进入管理员后台。");
        Instant now = Instant.now(clock);
        Instant expiresAt = now.plus(GRANT_TTL);
        synchronized (issuanceLock) {
            grants.entrySet().removeIf(entry -> !entry.getValue().expiresAt().isAfter(now));
            if (grants.size() >= MAX_GRANTS)
                throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "ADMIN_GRANT_CAPACITY", "后台授权暂时繁忙，请稍后重试。");
            byte[] bytes = new byte[32];
            String token;
            do {
                random.nextBytes(bytes);
                token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
            } while (grants.putIfAbsent(hash(token), new Grant(userId, hash(bearer), expiresAt,
                    administrator.role(), administrator.credentialVersion())) != null);
            return new IssuedGrant(token, expiresAt);
        }
    }

    public boolean isValid(String userId, String authorization, String grantToken) {
        String bearer = bearer(authorization);
        if (bearer == null || !validToken(grantToken)) return false;
        String digest = hash(grantToken);
        Grant grant = grants.get(digest);
        if (grant == null) return false;
        if (!grant.expiresAt().isAfter(Instant.now(clock))) {
            grants.remove(digest, grant);
            return false;
        }
        if (!grant.userId().equals(userId) || !MessageDigest.isEqual(
                grant.bearerHash().getBytes(StandardCharsets.US_ASCII), hash(bearer).getBytes(StandardCharsets.US_ASCII)))
            return false;
        AdminAccessService.Access administrator = access.accessFor(userId);
        if (administrator == null || !grant.role().equals(administrator.role())
                || !grant.credentialVersion().equals(administrator.credentialVersion())) {
            grants.remove(digest, grant);
            return false;
        }
        return true;
    }

    /** Idempotent. A different login session cannot revoke someone else's grant. */
    public void lock(String userId, String authorization, String grantToken) {
        if (!isValid(userId, authorization, grantToken)) return;
        grants.remove(hash(grantToken));
    }

    private static boolean validToken(String token) {
        return token != null && token.matches("[A-Za-z0-9_-]{43}");
    }

    static String bearer(String authorization) {
        if (authorization == null || !authorization.startsWith("Bearer ")) return null;
        String token = authorization.substring(7).trim();
        return token.length() >= 40 && token.length() <= 128 ? token : null;
    }

    static String hash(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }

    private record Grant(String userId, String bearerHash, Instant expiresAt, String role, String credentialVersion) { }
    public record IssuedGrant(String grantToken, Instant expiresAt) { }
}
