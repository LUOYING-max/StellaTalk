package com.stellatalk.backend.admin;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.AdminProperties;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

class AdminGrantServiceTest {
    private static final String KEY = "administrator-access-test-key";
    private static final String BEARER = "Bearer " + "normal-session-a-".repeat(4);
    private static final String OTHER_BEARER = "Bearer " + "normal-session-b-".repeat(4);
    private final BCryptPasswordEncoder passwords = new BCryptPasswordEncoder(4);
    private final MutableClock clock = new MutableClock();

    static class MutableClock extends Clock {
        Instant now = Instant.parse("2026-11-11T04:00:00Z");
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    private AdminGrantService service() {
        return new AdminGrantService(access(passwords.encode(KEY)), passwords, clock);
    }

    private AdminAccessService access(String configured) {
        AdminAccessService access = mock(AdminAccessService.class);
        when(access.accessFor(anyString())).thenAnswer(call ->
                Set.of("admin", "other-admin").contains(call.getArgument(0))
                        ? new AdminAccessService.Access("super_admin", configured, "super-version") : null);
        return access;
    }

    @Test void missingOrMalformedServerHashFailsClosedEvenForAnAllowedAccount() {
        for (String configured : new String[] {null, "", "not-a-bcrypt-hash"}) {
            var service = new AdminGrantService(access(configured == null ? "" : configured), passwords, clock);
            ApiException exception = assertThrows(ApiException.class, () -> service.unlock("admin", BEARER, KEY));
            assertEquals(HttpStatus.FORBIDDEN, exception.getStatus());
            assertEquals("ADMIN_ACCESS_UNAVAILABLE", exception.getCode());
        }
    }

    @Test void wrongEmptyAndOverlongKeysDoNotIssueAGrant() {
        var service = service();
        for (String key : new String[] {null, "", " ", "incorrect-key", "x".repeat(73), "樱".repeat(25)}) {
            ApiException exception = assertThrows(ApiException.class, () -> service.unlock("admin", BEARER, key));
            assertEquals(HttpStatus.FORBIDDEN, exception.getStatus());
            assertEquals("ADMIN_KEY_INVALID", exception.getCode());
        }
    }

    @Test void theKeyAloneDoesNotAuthorizeAnOrdinaryAccountOrAnInvalidLoginSession() {
        var service = service();
        assertThrows(ApiException.class, () -> service.unlock("ordinary", BEARER, KEY));
        assertThrows(ApiException.class, () -> service.unlock("admin", null, KEY));
        assertThrows(ApiException.class, () -> service.unlock("admin", "Bearer short", KEY));
        assertThrows(ApiException.class, () -> service.unlock("admin", "Basic " + "x".repeat(64), KEY));
    }

    @Test void tokensAreRandomBoundToBothAccountAndOriginalBearerAndNeverStoredAsPlaintext() throws Exception {
        var service = service();
        var first = service.unlock("admin", BEARER, KEY);
        var second = service.unlock("admin", BEARER, KEY);
        assertTrue(first.grantToken().matches("[A-Za-z0-9_-]{43}"));
        assertNotEquals(first.grantToken(), second.grantToken());
        assertTrue(service.isValid("admin", BEARER, first.grantToken()));
        assertFalse(service.isValid("other-admin", BEARER, first.grantToken()));
        assertFalse(service.isValid("admin", OTHER_BEARER, first.grantToken()));
        assertFalse(service.isValid("ordinary", BEARER, first.grantToken()));
        var field = AdminGrantService.class.getDeclaredField("grants");
        field.setAccessible(true);
        Map<?, ?> stored = (Map<?, ?>) field.get(service);
        assertEquals(2, stored.size());
        assertFalse(stored.toString().contains(first.grantToken()));
        assertFalse(stored.toString().contains(BEARER.substring(7)));
        assertFalse(stored.toString().contains(KEY));
        assertTrue(stored.keySet().stream().allMatch(value -> value.toString().matches("[0-9a-f]{64}")));
    }

    @Test void surroundingWhitespaceFromACopiedKeyIsIgnored() {
        var service = service();
        var issued = service.unlock("admin", BEARER, "  " + KEY + "\r\n");
        assertTrue(service.isValid("admin", BEARER, issued.grantToken()));
    }

    @Test void grantsExpireAfterAnAbsoluteThirtyMinutesWithoutSlidingExtension() {
        var service = service();
        var issued = service.unlock("admin", BEARER, KEY);
        assertEquals(clock.now.plusSeconds(1800), issued.expiresAt());
        clock.now = clock.now.plusSeconds(1799);
        assertTrue(service.isValid("admin", BEARER, issued.grantToken()));
        clock.now = clock.now.plusSeconds(1);
        assertFalse(service.isValid("admin", BEARER, issued.grantToken()));
    }

    @Test void lockingOnlyRevokesTheCurrentBoundGrantAndRestartInvalidatesAllGrants() {
        var service = service();
        var first = service.unlock("admin", BEARER, KEY);
        var second = service.unlock("admin", BEARER, KEY);
        service.lock("admin", OTHER_BEARER, first.grantToken());
        assertTrue(service.isValid("admin", BEARER, first.grantToken()));
        service.lock("admin", BEARER, first.grantToken());
        service.lock("admin", BEARER, first.grantToken());
        assertFalse(service.isValid("admin", BEARER, first.grantToken()));
        assertTrue(service.isValid("admin", BEARER, second.grantToken()));
        assertFalse(service().isValid("admin", BEARER, second.grantToken()));
    }

    @Test void theGrantStoreIsBoundedAndExpiredEntriesAreReclaimedBeforeIssuance() {
        PasswordEncoder encoder = mock(PasswordEncoder.class);
        when(encoder.matches(anyString(), anyString())).thenReturn(true);
        var service = new AdminGrantService(access("$2a$04$" + "a".repeat(53)), encoder, clock);
        for (int index = 0; index < AdminGrantService.MAX_GRANTS; index++) service.unlock("admin", BEARER, KEY);
        ApiException full = assertThrows(ApiException.class, () -> service.unlock("admin", BEARER, KEY));
        assertEquals("ADMIN_GRANT_CAPACITY", full.getCode());
        clock.now = clock.now.plusSeconds(1800);
        assertDoesNotThrow(() -> service.unlock("admin", BEARER, KEY));
    }

    @Test void delegatedAdministratorUsesPersonalKeyAndRevocationOrReassignmentInvalidatesOldGrants() {
        AdminAccessService access = mock(AdminAccessService.class);
        var firstAccess = new AdminAccessService.Access("admin", passwords.encode(KEY), "membership-first");
        when(access.accessFor("delegated")).thenReturn(firstAccess);
        var service = new AdminGrantService(access, passwords, clock);
        var issued = service.unlock("delegated", BEARER, KEY);
        assertTrue(service.isValid("delegated", BEARER, issued.grantToken()));
        assertEquals("ADMIN_KEY_INVALID", assertThrows(ApiException.class,
                () -> service.unlock("delegated", BEARER, "another-persons-key")).getCode());
        when(access.accessFor("delegated")).thenReturn(
                new AdminAccessService.Access("admin", passwords.encode(KEY), "membership-second"));
        assertFalse(service.isValid("delegated", BEARER, issued.grantToken()));
        var second = service.unlock("delegated", BEARER, KEY);
        when(access.accessFor("delegated")).thenReturn(null);
        assertFalse(service.isValid("delegated", BEARER, second.grantToken()));
        assertThrows(ApiException.class, () -> service.unlock("delegated", BEARER, KEY));
    }
}
