package com.stellatalk.backend.activity;

import java.sql.Date;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class UserActivityService {
    public static final ZoneId REPORTING_ZONE = ZoneId.of("Asia/Shanghai");
    private static final Logger LOG = LoggerFactory.getLogger(UserActivityService.class);
    private static final int MAX_RECENT_USERS = 10_000;
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final ConcurrentHashMap<String, Instant> recentWrites = new ConcurrentHashMap<>();

    public UserActivityService(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /** One row per account and reporting day; statistics never block normal account requests. */
    public void record(String userId) {
        if (userId == null || userId.isBlank()) return;
        Instant now = Instant.now(clock);
        recentWrites.compute(userId, (id, previous) -> {
            if (previous != null && previous.atZone(REPORTING_ZONE).toLocalDate()
                    .equals(now.atZone(REPORTING_ZONE).toLocalDate()) && now.isBefore(previous.plusSeconds(60)))
                return previous;
            try {
                jdbc.update("""
                        INSERT INTO user_activity_daily (user_id, activity_date, last_seen_at)
                        VALUES (?, ?, ?)
                        ON DUPLICATE KEY UPDATE last_seen_at = GREATEST(last_seen_at, ?)
                        """, id, Date.valueOf(now.atZone(REPORTING_ZONE).toLocalDate()),
                        Timestamp.from(now), Timestamp.from(now));
            } catch (DataAccessException exception) {
                // Deliberately omit account IDs, connection strings and database exception text.
                LOG.warn("User activity statistics are temporarily unavailable.");
            }
            return now;
        });
        // This is only a write-throttling cache. Eviction never discards stored activity.
        if (recentWrites.size() > MAX_RECENT_USERS) recentWrites.clear();
    }
}
