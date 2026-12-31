package com.stellatalk.backend.admin;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.AdminProperties;
import java.sql.ResultSet;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

@ExtendWith(MockitoExtension.class)
class AdminAccessServiceTest {
    private static final Instant NOW = Instant.parse("2026-11-11T08:00:00Z");
    @Mock JdbcTemplate jdbc;
    private final BCryptPasswordEncoder passwords = new BCryptPasswordEncoder(4);
    private AdminAccessService service;

    @BeforeEach void setUp() {
        service = new AdminAccessService(new AdminProperties(Set.of("super"), "super-key-hash"), jdbc,
                passwords, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @Test void configuredSuperAdministratorHasPriorityAndDoesNotDependOnDelegatedRows() {
        var access = service.accessFor("super");
        assertEquals("super_admin", access.role());
        assertEquals("super-key-hash", access.accessKeyHash());
        assertEquals("super_admin", service.userRole("super", true));
        assertEquals("admin", service.userRole("another", true));
        assertEquals("user", service.userRole("another", false));
        verifyNoInteractions(jdbc);
    }

    @Test void changingTheConfiguredSuperAdministratorKeyChangesItsCredentialVersion() {
        String first = service.accessFor("super").credentialVersion();
        var changed = new AdminAccessService(new AdminProperties(Set.of("super"), "changed-key-hash"), jdbc,
                passwords, Clock.fixed(NOW, ZoneOffset.UTC));
        assertNotEquals(first, changed.accessFor("super").credentialVersion());
        assertEquals(64, first.length());
        assertFalse(first.contains("super-key-hash"));
    }

    @Test void missingConfigurationAndMembershipDoNotAutoGrantAnyAccount() {
        service = new AdminAccessService(new AdminProperties(null), jdbc, passwords,
                Clock.fixed(NOW, ZoneOffset.UTC));
        assertNull(service.accessFor(null));
        assertNull(service.accessFor(""));
        assertNull(service.accessFor("first-registered-user"));
        assertFalse(service.isSuperAdministrator("first-registered-user"));
    }

    @Test void delegatedAccessLoadsOnlyItsPersonalCredentialAndVersion() throws Exception {
        ResultSet row = mock(ResultSet.class);
        when(row.getString("access_key_hash")).thenReturn("personal-bcrypt-hash");
        when(row.getString("credential_version")).thenReturn("personal-version");
        when(jdbc.query(contains("FROM admin_memberships"), any(RowMapper.class), eq("target")))
                .thenAnswer(call -> List.of(((RowMapper<?>) call.getArgument(1)).mapRow(row, 0)));
        var access = service.accessFor("target");
        assertEquals("admin", access.role());
        assertEquals("personal-bcrypt-hash", access.accessKeyHash());
        assertEquals("personal-version", access.credentialVersion());
    }

    @Test void ordinaryAndDelegatedAdministratorsCannotMutatePermissions() {
        for (String actor : List.of("ordinary", "delegated")) {
            assertEquals(HttpStatus.FORBIDDEN,
                    assertThrows(ApiException.class, () -> service.grant(actor, "target")).getStatus());
            assertEquals(HttpStatus.FORBIDDEN,
                    assertThrows(ApiException.class, () -> service.revoke(actor, "target")).getStatus());
        }
        verifyNoInteractions(jdbc);
    }

    @Test void configuredSuperAdministratorsCannotBePromotedOverwrittenOrRevoked() {
        assertEquals("SUPER_ADMIN_IMMUTABLE",
                assertThrows(ApiException.class, () -> service.grant("super", "super")).getCode());
        assertEquals("SUPER_ADMIN_IMMUTABLE",
                assertThrows(ApiException.class, () -> service.revoke("super", "super")).getCode());
        verifyNoInteractions(jdbc);
    }

    @Test void databaseCanonicalIdentityPreventsCaseInsensitiveTargetAliasesFromChangingASuperAdministrator() throws Exception {
        target("SUPER", "super", true);
        assertEquals("SUPER_ADMIN_IMMUTABLE",
                assertThrows(ApiException.class, () -> service.grant("super", "SUPER")).getCode());
        assertEquals("SUPER_ADMIN_IMMUTABLE",
                assertThrows(ApiException.class, () -> service.revoke("super", "SUPER")).getCode());
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test void grantingReturnsAnIndependentRandomKeyButOnlyStoresItsBcryptHash() throws Exception {
        target(true);
        when(jdbc.queryForObject(contains("SELECT COUNT(*) FROM admin_memberships"), eq(Long.class), eq("target")))
                .thenReturn(0L);
        var result = service.grant("super", "target");
        assertTrue(result.accessKey().matches("[A-Za-z0-9_-]{43}"));
        assertFalse(result.toString().contains(result.accessKey()));
        assertEquals("admin", result.administrator().role());
        assertEquals("target", result.administrator().id());
        assertEquals("测试用户", result.administrator().displayName());
        ArgumentCaptor<String> hash = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> version = ArgumentCaptor.forClass(String.class);
        verify(jdbc).update(contains("INSERT INTO admin_memberships"), eq("target"), hash.capture(),
                version.capture(), eq("super"), eq(Timestamp.from(NOW)));
        assertNotEquals(result.accessKey(), hash.getValue());
        assertTrue(passwords.matches(result.accessKey(), hash.getValue()));
        assertDoesNotThrow(() -> UUID.fromString(version.getValue()));
    }

    @Test void assignmentRequiresAVerifiedExistingUserAndNeverSilentlyRotatesAnExistingKey() throws Exception {
        target(false);
        assertEquals("ADMIN_EMAIL_UNVERIFIED",
                assertThrows(ApiException.class, () -> service.grant("super", "target")).getCode());
        verify(jdbc, never()).update(anyString(), any(Object[].class));
        reset(jdbc);
        target(true);
        when(jdbc.queryForObject(contains("SELECT COUNT(*) FROM admin_memberships"), eq(Long.class), eq("target")))
                .thenReturn(1L);
        assertEquals("ADMIN_ALREADY_ASSIGNED",
                assertThrows(ApiException.class, () -> service.grant("super", "target")).getCode());
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test void unknownAndInvalidTargetsAreRejectedWithoutChangingMemberships() {
        assertEquals(HttpStatus.NOT_FOUND,
                assertThrows(ApiException.class, () -> service.grant("super", "missing")).getStatus());
        assertEquals(HttpStatus.NOT_FOUND,
                assertThrows(ApiException.class, () -> service.revoke("super", "missing")).getStatus());
        for (String target : List.of("", "x".repeat(37), "target\n"))
            assertEquals("VALIDATION", assertThrows(ApiException.class,
                    () -> service.grant("super", target)).getCode());
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test void revocationIsIdempotentAndDoesNotTouchTheOrdinaryLoginSession() throws Exception {
        target(true);
        service.revoke("super", "target");
        service.revoke("super", "target");
        verify(jdbc, times(2)).update("DELETE FROM admin_memberships WHERE user_id = ?", "target");
        verify(jdbc, never()).update(contains("auth_sessions"), any(Object[].class));
        verify(jdbc, never()).update(contains("UPDATE users"), any(Object[].class));
    }

    @SuppressWarnings("unchecked")
    private void target(boolean verified) throws Exception {
        target("target", "target", verified);
    }

    @SuppressWarnings("unchecked")
    private void target(String requested, String actual, boolean verified) throws Exception {
        ResultSet row = mock(ResultSet.class);
        when(row.getString("id")).thenReturn(actual);
        when(row.getString("username")).thenReturn("user");
        when(row.getString("display_name")).thenReturn("测试用户");
        when(row.getObject("email_verified_at")).thenReturn(verified ? Timestamp.from(NOW) : null);
        when(jdbc.query(contains("FOR UPDATE"), any(RowMapper.class), eq(requested)))
                .thenAnswer(call -> List.of(((RowMapper<?>) call.getArgument(1)).mapRow(row, 0)));
    }
}
