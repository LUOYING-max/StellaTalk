package com.stellatalk.backend.admin;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.stellatalk.backend.auth.AuthSessionEntity;
import com.stellatalk.backend.auth.AuthSessionRepository;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.AuthProperties;
import java.sql.ResultSet;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

class AdminDeviceSessionServiceTest {
    private static final String USER = "administrator";
    private static final String BEARER = "s".repeat(43);
    private static final String DEVICE = "d".repeat(43);
    private static final String KEY = "test-personal-administrator-key";
    private static final String ACCOUNT_VERSION = AdminGrantService.hash("stored-account-password-hash");
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final AdminAccessService access = mock(AdminAccessService.class);
    private final AuthSessionRepository sessions = mock(AuthSessionRepository.class);
    private final BCryptPasswordEncoder passwords = new BCryptPasswordEncoder(4);
    private final MutableClock clock = new MutableClock();
    private AdminAccessService.Access identity;
    private AdminGrantService grants;
    private AdminDeviceSessionService service;
    private AuthSessionEntity normal;

    static class MutableClock extends Clock {
        Instant now = Instant.parse("2026-11-11T05:00:00Z");
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    @BeforeEach void setUp() throws Exception {
        identity = new AdminAccessService.Access("admin", passwords.encode(KEY), "credential-version");
        when(access.accessFor(USER)).thenReturn(identity);
        normal = new AuthSessionEntity("normal-session", USER, AdminGrantService.hash(BEARER),
                clock.now, clock.now.plus(Duration.ofDays(30)));
        when(sessions.findById("normal-session")).thenReturn(Optional.of(normal));
        when(sessions.findByTokenHashAndRevokedAtIsNullAndExpiresAtAfter(eq(AdminGrantService.hash(BEARER)), any()))
                .thenReturn(Optional.of(normal));
        grants = new AdminGrantService(access, passwords, clock);
        service = newService(grants);
        account("stored-account-password-hash", true);
    }

    private AdminDeviceSessionService newService(AdminGrantService grantService) {
        return new AdminDeviceSessionService(jdbc, access, grantService, sessions,
                new AuthProperties("unused", Duration.ofDays(30), Duration.ofMinutes(10), Duration.ofMinutes(1), 5, 5), clock);
    }

    @Test void rememberRequiresAVerifiedGrantAndStoresOnlyCredentialDigests() {
        String grant = grants.unlock(USER, "Bearer " + BEARER, KEY).grantToken();
        var remembered = service.remember(USER, "Bearer " + BEARER, grant);
        assertTrue(remembered.refreshToken().matches("[A-Za-z0-9_-]{43}"));
        assertEquals(BEARER, remembered.accessToken());
        assertFalse(remembered.toString().contains(remembered.refreshToken()));
        assertFalse(remembered.toString().contains(BEARER));
        ArgumentCaptor<String> digest = ArgumentCaptor.forClass(String.class);
        verify(jdbc).update(contains("INSERT INTO admin_device_sessions"), digest.capture(), eq(USER),
                eq("normal-session"), eq(AdminGrantService.hash(BEARER)), eq("admin"), eq("credential-version"),
                eq(ACCOUNT_VERSION), any());
        assertEquals(AdminGrantService.hash(remembered.refreshToken()), digest.getValue());
        assertNotEquals(remembered.refreshToken(), digest.getValue());
        assertThrows(ApiException.class, () -> service.remember(USER, "Bearer " + BEARER, "invalid-grant"));
    }

    @Test void resumeSurvivesLostInMemoryGrantsAndReusesAStillValidNormalSession() throws Exception {
        device("admin", "credential-version", ACCOUNT_VERSION);
        var restartedGrants = new AdminGrantService(access, passwords, clock);
        service = newService(restartedGrants);
        var resumed = service.resume(DEVICE, "Bearer " + BEARER);
        assertEquals(BEARER, resumed.accessToken());
        assertEquals(DEVICE, resumed.refreshToken());
        assertTrue(restartedGrants.isValid(USER, "Bearer " + BEARER, resumed.grantToken()));
        assertEquals(clock.now.plus(Duration.ofMinutes(30)), resumed.expiresAt());
        verify(sessions, never()).save(any());
        assertFalse(resumed.toString().contains(DEVICE));
    }

    @Test void deviceHasNoTimeExpiryAndTransparentlyReplacesAnExpiredOrdinarySession() throws Exception {
        device("admin", "credential-version", ACCOUNT_VERSION);
        clock.now = clock.now.plus(Duration.ofDays(3650));
        var resumed = service.resume(DEVICE, "Bearer " + BEARER);
        assertNotEquals(BEARER, resumed.accessToken());
        assertTrue(resumed.accessToken().matches("[A-Za-z0-9_-]{43}"));
        assertEquals(DEVICE, resumed.refreshToken());
        ArgumentCaptor<AuthSessionEntity> saved = ArgumentCaptor.forClass(AuthSessionEntity.class);
        verify(sessions, times(2)).save(saved.capture());
        assertEquals(clock.now, saved.getAllValues().getFirst().getRevokedAt());
        var replacement = saved.getAllValues().getLast();
        assertEquals(USER, replacement.getUserId());
        assertEquals(clock.now.plus(Duration.ofDays(30)), replacement.getExpiresAt());
        assertEquals(AdminGrantService.hash(resumed.accessToken()), replacement.getTokenHash());
        verify(jdbc).update(contains("UPDATE admin_device_sessions SET"), eq(replacement.getId()),
                eq(replacement.getTokenHash()), eq(AdminGrantService.hash(DEVICE)));
    }

    @Test void aRevokedOrdinarySessionIsNeverResurrected() throws Exception {
        device("admin", "credential-version", ACCOUNT_VERSION);
        normal.revoke(clock.now);
        assertEquals("ADMIN_DEVICE_SESSION_INVALID",
                assertThrows(ApiException.class, () -> service.resume(DEVICE, "Bearer " + BEARER)).getCode());
        verify(sessions, never()).save(any());
    }

    @Test void aDeviceRevokedWhileWaitingForTheAccountCannotRestoreASession() throws Exception {
        ResultSet row = device("admin", "credential-version", ACCOUNT_VERSION);
        var reads = new java.util.concurrent.atomic.AtomicInteger();
        when(jdbc.query(contains("FROM admin_device_sessions WHERE token_hash"), any(RowMapper.class), eq(AdminGrantService.hash(DEVICE))))
                .thenAnswer(call -> reads.incrementAndGet() == 1
                        ? List.of(((RowMapper<?>) call.getArgument(1)).mapRow(row, 0)) : List.of());
        assertEquals("ADMIN_DEVICE_SESSION_INVALID",
                assertThrows(ApiException.class, () -> service.resume(DEVICE, "Bearer " + BEARER)).getCode());
        verify(sessions, never()).save(any());
    }

    @Test void missingOrMalformedDeviceTokensCannotAuthenticateAnAdministrator() {
        for (String value : new String[] {null, "", "short", "d".repeat(44), "d".repeat(42) + "!"})
            assertThrows(ApiException.class, () -> service.resume(value, "Bearer " + BEARER));
        assertThrows(ApiException.class, () -> service.resume(DEVICE, "Bearer " + BEARER));
        verify(sessions, never()).save(any());
    }

    @Test void administratorRevocationReassignmentAndRoleChangesInvalidateTheDevice() throws Exception {
        device("admin", "credential-version", ACCOUNT_VERSION);
        when(access.accessFor(USER)).thenReturn(null);
        assertThrows(ApiException.class, () -> service.resume(DEVICE, "Bearer " + BEARER));
        when(access.accessFor(USER)).thenReturn(new AdminAccessService.Access("admin", identity.accessKeyHash(), "new-version"));
        assertThrows(ApiException.class, () -> service.resume(DEVICE, "Bearer " + BEARER));
        when(access.accessFor(USER)).thenReturn(new AdminAccessService.Access("super_admin", identity.accessKeyHash(), "credential-version"));
        assertThrows(ApiException.class, () -> service.resume(DEVICE, "Bearer " + BEARER));
        verify(sessions, never()).save(any());
    }

    @Test void changedAccountPasswordAndUnverifiedAccountsInvalidateTheDevice() throws Exception {
        device("admin", "credential-version", ACCOUNT_VERSION);
        account("changed-password-hash", true);
        assertThrows(ApiException.class, () -> service.resume(DEVICE, "Bearer " + BEARER));
        account("stored-account-password-hash", false);
        assertThrows(ApiException.class, () -> service.resume(DEVICE, "Bearer " + BEARER));
    }

    @Test void explicitDeviceLogoutRevokesOnlyTheDeviceAndItsOwnNormalSession() throws Exception {
        device("admin", "credential-version", ACCOUNT_VERSION);
        service.logout(DEVICE);
        verify(jdbc).update("DELETE FROM admin_device_sessions WHERE token_hash = ?", AdminGrantService.hash(DEVICE));
        verify(sessions).findById("normal-session");
        verify(sessions).save(normal);
        assertEquals(clock.now, normal.getRevokedAt());
        verify(sessions, never()).revokeAllForUser(any(), any());
    }

    @Test void legacyLockForgetsOnlyTheMatchingDeviceAndPreservesChatSession() {
        service.forget(USER, "Bearer " + BEARER);
        verify(jdbc).update("DELETE FROM admin_device_sessions WHERE user_id = ? AND bearer_hash = ?",
                USER, AdminGrantService.hash(BEARER));
        verify(sessions, never()).save(any());
        verify(sessions, never()).revokeAllForUser(any(), any());
    }

    @SuppressWarnings("unchecked")
    private void account(String hash, boolean verified) throws Exception {
        ResultSet row = mock(ResultSet.class);
        when(row.getString("password_hash")).thenReturn(hash);
        when(row.getObject("email_verified_at")).thenReturn(verified ? new Object() : null);
        when(jdbc.query(contains("SELECT password_hash"), any(RowMapper.class), eq(USER)))
                .thenAnswer(call -> java.util.Collections.singletonList(((RowMapper<?>) call.getArgument(1)).mapRow(row, 0)));
    }

    @SuppressWarnings("unchecked")
    private ResultSet device(String role, String version, String accountVersion) throws Exception {
        ResultSet row = mock(ResultSet.class);
        when(row.getString("token_hash")).thenReturn(AdminGrantService.hash(DEVICE));
        when(row.getString("user_id")).thenReturn(USER);
        when(row.getString("auth_session_id")).thenReturn("normal-session");
        when(row.getString("bearer_hash")).thenReturn(AdminGrantService.hash(BEARER));
        when(row.getString("administrator_role")).thenReturn(role);
        when(row.getString("credential_version")).thenReturn(version);
        when(row.getString("account_version")).thenReturn(accountVersion);
        when(jdbc.query(contains("FROM admin_device_sessions WHERE token_hash"), any(RowMapper.class), eq(AdminGrantService.hash(DEVICE))))
                .thenAnswer(call -> List.of(((RowMapper<?>) call.getArgument(1)).mapRow(row, 0)));
        return row;
    }
}
