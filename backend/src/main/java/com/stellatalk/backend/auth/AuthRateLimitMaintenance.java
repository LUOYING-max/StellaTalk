package com.stellatalk.backend.auth;

import java.time.Clock;
import java.time.Instant;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class AuthRateLimitMaintenance {
    private final JdbcTemplate jdbc;
    private final Clock clock;

    public AuthRateLimitMaintenance(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @Scheduled(fixedDelay = 21600000, initialDelay = 21600000)
    public void removeExpiredBuckets() {
        jdbc.update("DELETE FROM auth_rate_limits WHERE window_started_at < ?",
                java.sql.Timestamp.from(Instant.now(clock).minusSeconds(86400)));
    }
}
