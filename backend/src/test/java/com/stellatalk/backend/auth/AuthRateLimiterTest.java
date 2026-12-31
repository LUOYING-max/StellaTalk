package com.stellatalk.backend.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.AuthProperties;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;

@ExtendWith(MockitoExtension.class)
class AuthRateLimiterTest {
    @Mock JdbcTemplate jdbc;
    private AuthRateLimiter limiter;

    @BeforeEach
    void setUp() {
        AuthProperties properties = new AuthProperties("test-code-pepper-value-at-least-32-bytes",
                Duration.ofDays(30), Duration.ofMinutes(10), Duration.ofMinutes(1), 5, 5);
        limiter = new AuthRateLimiter(jdbc, properties,
                Clock.fixed(Instant.parse("2026-10-31T20:00:00Z"), ZoneOffset.UTC));
    }

    @Test
    void acceptsRequestsInsideTheWindow() {
        MockHttpServletRequest request = request();
        when(jdbc.queryForObject(anyString(), eq(Integer.class), any(Object[].class))).thenReturn(2);

        limiter.check(request, "login", 20, Duration.ofMinutes(15));

        verify(jdbc).update(anyString(), any(Object[].class));
    }

    @Test
    void rejectsRequestsAfterTheConfiguredLimit() {
        when(jdbc.queryForObject(anyString(), eq(Integer.class), any(Object[].class))).thenReturn(21);

        ApiException exception = assertThrows(ApiException.class,
                () -> limiter.check(request(), "login", 20, Duration.ofMinutes(15)));

        assertEquals(HttpStatus.TOO_MANY_REQUESTS, exception.getStatus());
        verify(jdbc).update(anyString(), any(Object[].class));
    }

    private MockHttpServletRequest request() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("203.0.113.24");
        return request;
    }
}
