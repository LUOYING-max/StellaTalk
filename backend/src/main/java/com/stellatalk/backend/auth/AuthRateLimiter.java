package com.stellatalk.backend.auth;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.AuthProperties;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import jakarta.servlet.http.HttpServletRequest;

@Service
public class AuthRateLimiter {
    private final JdbcTemplate jdbc;
    private final AuthProperties properties;
    private final Clock clock;

    public AuthRateLimiter(JdbcTemplate jdbc, AuthProperties properties, Clock clock) {
        this.jdbc = jdbc;
        this.properties = properties;
        this.clock = clock;
    }

    public void check(HttpServletRequest request, String operation, int maximum, Duration window) {
        Instant now = Instant.now(clock);
        Timestamp current = Timestamp.from(now);
        Timestamp cutoff = Timestamp.from(now.minus(window));
        String address = request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
        String keyHash = hmac(operation + ":" + address);
        // VALUES() keeps this upsert compatible with MySQL 5.7; the 8.0 `AS incoming` alias is not available there.
        jdbc.update("""
                INSERT INTO auth_rate_limits (key_hash, operation, window_started_at, request_count)
                VALUES (?, ?, ?, 1)
                ON DUPLICATE KEY UPDATE
                    request_count = IF(auth_rate_limits.window_started_at <= ?, 1,
                        auth_rate_limits.request_count + 1),
                    window_started_at = IF(auth_rate_limits.window_started_at <= ?,
                        VALUES(window_started_at), auth_rate_limits.window_started_at)
                """, keyHash, operation, current, cutoff, cutoff);
        Integer count = jdbc.queryForObject(
                "SELECT request_count FROM auth_rate_limits WHERE key_hash = ? AND operation = ?",
                Integer.class, keyHash, operation);
        if (count != null && count > maximum) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMIT", "请求过于频繁，请稍后重试。" );
        }
    }

    private String hmac(String value) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(properties.codePepper().getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(value.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.GeneralSecurityException exception) {
            throw new IllegalStateException("HMAC-SHA256 is unavailable", exception);
        }
    }
}
