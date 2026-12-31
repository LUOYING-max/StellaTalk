package com.stellatalk.backend.activity;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.stellatalk.backend.auth.UserPrincipal;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

class UserActivityTest {
    static class MutableClock extends Clock {
        Instant now = Instant.parse("2026-11-10T15:59:50Z");
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    @AfterEach void clearPrincipal() { SecurityContextHolder.clearContext(); }

    @Test void writesOncePerMinuteButAlwaysRecordsANewReportingDay() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        MutableClock clock = new MutableClock();
        UserActivityService activity = new UserActivityService(jdbc, clock);
        activity.record("account");
        activity.record("account");
        verify(jdbc, times(1)).update(anyString(), eq("account"), eq(Date.valueOf("2026-11-10")),
                eq(Timestamp.from(clock.now)), eq(Timestamp.from(clock.now)));
        clock.now = Instant.parse("2026-11-10T16:00:05Z");
        activity.record("account");
        verify(jdbc, times(1)).update(anyString(), eq("account"), eq(Date.valueOf("2026-11-11")),
                eq(Timestamp.from(clock.now)), eq(Timestamp.from(clock.now)));
        clock.now = clock.now.plusSeconds(61);
        activity.record("account");
        verify(jdbc, times(3)).update(anyString(), any(Object[].class));
    }

    @Test void databaseStatisticsFailureDoesNotInterruptNormalTrafficOrRepeatedlyRetry() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.update(anyString(), any(Object[].class)))
                .thenThrow(new DataAccessResourceFailureException("sensitive connection detail"));
        UserActivityService activity = new UserActivityService(jdbc, new MutableClock());
        assertDoesNotThrow(() -> activity.record("account"));
        assertDoesNotThrow(() -> activity.record("account"));
        verify(jdbc, times(1)).update(anyString(), any(Object[].class));
    }

    @Test void anonymousAndAdministratorPageRequestsDoNotCreateActivity() throws Exception {
        UserActivityService service = mock(UserActivityService.class);
        UserActivityFilter filter = new UserActivityFilter(service);
        filter.doFilter(new MockHttpServletRequest("GET", "/api/v1/me"),
                new MockHttpServletResponse(), new MockFilterChain());
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                new UserPrincipal("admin"), null, List.of()));
        filter.doFilter(new MockHttpServletRequest("GET", "/api/v1/admin/overview"),
                new MockHttpServletResponse(), new MockFilterChain());
        filter.doFilter(new MockHttpServletRequest("OPTIONS", "/api/v1/me"),
                new MockHttpServletResponse(), new MockFilterChain());
        verifyNoInteractions(service);
    }

    @Test void authenticatedHeartbeatRecordsThePrincipalAndContinuesTheChain() throws Exception {
        UserActivityService service = mock(UserActivityService.class);
        UserActivityFilter filter = new UserActivityFilter(service);
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                new UserPrincipal("actual-account"), null, List.of()));
        MockFilterChain chain = new MockFilterChain();
        filter.doFilter(new MockHttpServletRequest("POST", "/api/v1/me/activity"),
                new MockHttpServletResponse(), chain);
        verify(service).record("actual-account");
        assertNotNull(chain.getRequest());
    }
}
