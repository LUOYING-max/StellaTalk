package com.stellatalk.backend.admin;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.AdminProperties;
import com.stellatalk.backend.config.ReleaseProperties;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

@ExtendWith(MockitoExtension.class)
class AdminServiceTest {
    private static final Instant NOW = Instant.parse("2026-11-10T16:30:00Z");
    @Mock JdbcTemplate jdbc;
    @Mock AdminAccessService access;
    private AdminService service;

    @BeforeEach void setUp() {
        service = new AdminService(jdbc, Clock.fixed(NOW, ZoneOffset.UTC),
                new ReleaseProperties("1.0.42", "v1", "1", "1", "", "", "stable", ""), access);
    }

    @Test void emptyConfigurationGrantsNobodyAndOnlyExactImmutableIdsAreAllowed() {
        assertFalse(new AdminProperties(null).isAdministrator("first-user"));
        AdminProperties properties = new AdminProperties(Set.of(" admin-a,admin-b ", ""));
        assertTrue(properties.isAdministrator("admin-a"));
        assertTrue(properties.isAdministrator("admin-b"));
        assertFalse(properties.isAdministrator(null));
        assertFalse(properties.isAdministrator("ADMIN-A"));
        assertFalse(properties.isAdministrator("admin-c"));
    }

    @Test void overviewUsesShanghaiDayBoundariesAndZeroFillsUnobservedDays() {
        when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class))).thenAnswer(call -> {
            String sql = call.getArgument(0);
            if (sql.equals("SELECT COUNT(*) FROM users")) return 10L;
            if (sql.contains("email_verified_at IS NOT NULL")) return 7L;
            if (sql.contains("auth_sessions")) return 3L;
            if (sql.contains("created_at >=")) return 2L;
            return 0L;
        });
        AdminService.Overview result = service.overview(7);
        assertEquals("Asia/Shanghai", result.timezone());
        assertEquals(NOW, result.generatedAt());
        assertEquals(10, result.totalUsers());
        assertEquals(7, result.verifiedUsers());
        assertEquals(3, result.pendingVerificationUsers());
        assertEquals(2, result.newUsersToday());
        assertEquals(0, result.activeUsersToday());
        assertEquals(0, result.activeUsers7d());
        assertEquals(0, result.activeUsers30d());
        assertEquals(3, result.activeSessions());
        assertEquals(7, result.series().size());
        assertEquals("2026-11-05", result.series().getFirst().date());
        assertEquals("2026-11-11", result.series().getLast().date());
        assertTrue(result.series().stream().allMatch(day -> day.active() == 0 && day.registered() == 0));
        assertEquals("running", result.runtime().status());
        assertEquals("1.0.42", result.runtime().version());
        verify(jdbc).queryForObject("SELECT COUNT(*) FROM users WHERE created_at >= ? AND created_at < ?", Long.class,
                Timestamp.from(Instant.parse("2026-11-10T16:00:00Z")), Timestamp.from(Instant.parse("2026-11-11T16:00:00Z")));
        verify(jdbc).queryForObject(contains("COUNT(DISTINCT user_id)"), eq(Long.class),
                eq(LocalDate.parse("2026-10-13")), eq(LocalDate.parse("2026-11-11")));
    }

    @Test void supportsThirtyDaySeriesAndRejectsUnboundedRangesBeforeQuerying() {
        assertEquals(30, service.overview(30).series().size());
        clearInvocations(jdbc);
        for (int days : List.of(-1, 0, 1, 31, 365))
            assertThrows(ApiException.class, () -> service.overview(days));
        verifyNoInteractions(jdbc);
    }

    @Test void searchEscapesWildcardCharactersAndUsesBoundParameters() {
        when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class))).thenReturn(21L);
        when(jdbc.query(anyString(), any(RowMapper.class), any(Object[].class))).thenReturn(List.of());
        AdminService.UserPage result = service.users("  a%_!  ", "verified", 1, 20);
        assertEquals(21, result.total());
        assertEquals(2, result.totalPages());
        assertEquals(1, result.page());
        verify(jdbc).queryForObject(contains("email_verified_at IS NOT NULL"), eq(Long.class),
                eq("%a!%!_!!%"), eq("%a!%!_!!%"), eq("%a!%!_!!%"));
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).query(sql.capture(), any(RowMapper.class),
                eq("%a!%!_!!%"), eq("%a!%!_!!%"), eq("%a!%!_!!%"), eq(20), eq(20L));
        assertFalse(sql.getValue().contains("a%_!"));
        assertFalse(sql.getValue().contains("password_hash"));
        assertFalse(sql.getValue().contains("token_hash"));
        assertTrue(sql.getValue().contains("ORDER BY u.created_at DESC, u.id DESC LIMIT ? OFFSET ?"));
    }

    @Test void invalidPagingFiltersAndSearchAreRejectedBeforeDatabaseAccess() {
        assertThrows(ApiException.class, () -> service.users("", "all", -1, 20));
        assertThrows(ApiException.class, () -> service.users("", "all", 100_001, 20));
        assertThrows(ApiException.class, () -> service.users("", "all", 0, 0));
        assertThrows(ApiException.class, () -> service.users("", "all", 0, 101));
        assertThrows(ApiException.class, () -> service.users("", "unrecognized", 0, 20));
        assertThrows(ApiException.class, () -> service.users("x".repeat(81), "all", 0, 20));
        assertThrows(ApiException.class, () -> service.users("hidden\nline", "all", 0, 20));
        verifyNoInteractions(jdbc);
    }
}
