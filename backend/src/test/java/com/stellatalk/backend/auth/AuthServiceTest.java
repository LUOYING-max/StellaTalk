package com.stellatalk.backend.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.AuthProperties;
import com.stellatalk.backend.user.UserEntity;
import com.stellatalk.backend.user.UserProfileEntity;
import com.stellatalk.backend.user.UserProfileRepository;
import com.stellatalk.backend.user.UserRepository;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

@ExtendWith(MockitoExtension.class)
class AuthServiceTest {
    private static final Instant NOW = Instant.parse("2026-10-31T20:00:00Z");

    @Mock UserRepository users;
    @Mock UserProfileRepository profiles;
    @Mock VerificationCodeRepository codes;
    @Mock PasswordResetCodeRepository resetCodes;
    @Mock AuthSessionRepository sessions;
    @Mock EmailDelivery emailDelivery;

    private BCryptPasswordEncoder passwordEncoder;
    private AuthService service;

    @BeforeEach
    void setUp() {
        passwordEncoder = new BCryptPasswordEncoder(4);
        AuthProperties properties = new AuthProperties("test-code-pepper-value-at-least-32-bytes",
                Duration.ofDays(30), Duration.ofMinutes(10), Duration.ofMinutes(1), 5, 5);
        service = new AuthService(users, profiles, codes, resetCodes, sessions, passwordEncoder, emailDelivery,
                properties, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @Test
    void registrationHashesPasswordAndSendsShortLivedCode() {
        when(users.existsByUsernameNormalized("stella")).thenReturn(false);
        when(users.existsByEmailNormalized("user@example.com")).thenReturn(false);
        when(users.save(any(UserEntity.class))).thenAnswer(call -> call.getArgument(0));
        when(profiles.save(any(UserProfileEntity.class))).thenAnswer(call -> call.getArgument(0));
        when(codes.countByUserIdAndCreatedAtAfter(anyString(), any())).thenReturn(0L);
        when(codes.findFirstByUserIdOrderByCreatedAtDesc(anyString())).thenReturn(java.util.Optional.empty());

        String message = service.register("stella", "User@Example.com", "a-long-test-password", "Stella");

        ArgumentCaptor<UserEntity> userCaptor = ArgumentCaptor.forClass(UserEntity.class);
        verify(users).save(userCaptor.capture());
        UserEntity savedUser = userCaptor.getValue();
        assertNotEquals("a-long-test-password", savedUser.getPasswordHash());
        assertTrue(passwordEncoder.matches("a-long-test-password", savedUser.getPasswordHash()));
        assertEquals("user@example.com", savedUser.getEmailNormalized());
        ArgumentCaptor<String> codeCaptor = ArgumentCaptor.forClass(String.class);
        verify(emailDelivery).sendVerificationCode(anyString(), codeCaptor.capture(), org.mockito.ArgumentMatchers.eq(10L));
        assertTrue(codeCaptor.getValue().matches("[0-9]{6}"));
        assertTrue(message.contains("验证邮件"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"星语庭", "星语庭User_1"})
    void chineseUsernameRegistrationPreservesTheNameAndNormalizesAsciiCase(String username) {
        when(users.save(any(UserEntity.class))).thenAnswer(call -> call.getArgument(0));
        String normalizedUsername = username.toLowerCase(java.util.Locale.ROOT);

        service.register(username, "Person@Example.com", "a-long-test-password", null);

        verify(users).existsByUsernameNormalized(normalizedUsername);
        verify(users).existsByEmailNormalized("person@example.com");
        ArgumentCaptor<UserEntity> userCaptor = ArgumentCaptor.forClass(UserEntity.class);
        verify(users).save(userCaptor.capture());
        assertEquals(username, userCaptor.getValue().getUsername());
        assertTrue(passwordEncoder.matches("a-long-test-password", userCaptor.getValue().getPasswordHash()));
        ArgumentCaptor<UserProfileEntity> profileCaptor = ArgumentCaptor.forClass(UserProfileEntity.class);
        verify(profiles).save(profileCaptor.capture());
        assertEquals(username, profileCaptor.getValue().getDisplayName());
        verify(emailDelivery).sendVerificationCode(anyString(), anyString(), anyLong());
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"ab", "星语", "星语庭@", "星 语庭", "星\u200B语庭", "星语庭😀", "ＡＢＣ"})
    void serviceRegistrationCannotBypassUsernameValidation(String username) {
        ApiException exception = assertThrows(ApiException.class,
                () -> service.register(username, "person@example.com", "a-long-test-password", null));

        assertEquals(HttpStatus.BAD_REQUEST, exception.getStatus());
        assertEquals("VALIDATION", exception.getCode());
        verify(users, never()).existsByUsernameNormalized(anyString());
        verify(users, never()).save(any(UserEntity.class));
        verify(emailDelivery, never()).sendVerificationCode(anyString(), anyString(), anyLong());
    }

    @Test
    void duplicateUsernameIsRejectedWithoutSendingEmail() {
        when(users.existsByUsernameNormalized("stella")).thenReturn(true);

        ApiException exception = assertThrows(ApiException.class,
                () -> service.register("stella", "other@example.com", "a-long-test-password", null));

        assertEquals(HttpStatus.CONFLICT, exception.getStatus());
        assertEquals("USERNAME_TAKEN", exception.getCode());
        verify(emailDelivery, never()).sendVerificationCode(anyString(), anyString(), anyLong());
        verify(users, never()).save(any(UserEntity.class));
    }

    @Test
    void duplicateEmailIsRejectedWithoutSendingEmail() {
        when(users.existsByUsernameNormalized("stella")).thenReturn(false);
        when(users.existsByEmailNormalized("user@example.com")).thenReturn(true);

        ApiException exception = assertThrows(ApiException.class,
                () -> service.register("stella", "user@example.com", "a-long-test-password", null));

        assertEquals(HttpStatus.CONFLICT, exception.getStatus());
        assertEquals("EMAIL_TAKEN", exception.getCode());
        verify(emailDelivery, never()).sendVerificationCode(anyString(), anyString(), anyLong());
        verify(users, never()).save(any(UserEntity.class));
    }

    @Test
    void validEmailCodeCanOnlyVerifyOnce() {
        when(users.existsByUsernameNormalized("stella")).thenReturn(false);
        when(users.existsByEmailNormalized("user@example.com")).thenReturn(false);
        when(users.save(any(UserEntity.class))).thenAnswer(call -> call.getArgument(0));
        when(profiles.save(any(UserProfileEntity.class))).thenAnswer(call -> call.getArgument(0));
        when(codes.countByUserIdAndCreatedAtAfter(anyString(), any())).thenReturn(0L);
        when(codes.findFirstByUserIdOrderByCreatedAtDesc(anyString())).thenReturn(java.util.Optional.empty());
        service.register("stella", "user@example.com", "a-long-test-password", null);

        ArgumentCaptor<VerificationCodeEntity> codeCaptor = ArgumentCaptor.forClass(VerificationCodeEntity.class);
        verify(codes, atLeastOnce()).save(codeCaptor.capture());
        VerificationCodeEntity verification = codeCaptor.getAllValues().get(0);
        ArgumentCaptor<UserEntity> userCaptor = ArgumentCaptor.forClass(UserEntity.class);
        verify(users, atLeastOnce()).save(userCaptor.capture());
        UserEntity user = userCaptor.getAllValues().get(0);
        ArgumentCaptor<String> rawCodeCaptor = ArgumentCaptor.forClass(String.class);
        verify(emailDelivery).sendVerificationCode(anyString(), rawCodeCaptor.capture(), anyLong());
        String rawCode = rawCodeCaptor.getValue();
        when(users.findByEmailNormalized("user@example.com")).thenReturn(java.util.Optional.of(user));
        when(codes.findFirstByUserIdAndConsumedAtIsNullOrderByCreatedAtDesc(user.getId()))
                .thenReturn(java.util.Optional.of(verification));

        assertTrue(service.verifyEmail("USER@example.com", rawCode));
        assertTrue(user.isEmailVerified());
        assertFalse(service.verifyEmail("user@example.com", rawCode));
    }

    @Test
    void verifiedLoginReturnsOpaqueTokenAndStoresOnlyItsDigest() {
        UserEntity user = new UserEntity("user-id", "stella", "stella", "user@example.com",
                "user@example.com", passwordEncoder.encode("a-long-test-password"), NOW);
        user.verifyEmail(NOW);
        UserProfileEntity profile = new UserProfileEntity(user.getId(), "Stella", NOW);
        when(users.findByEmailNormalizedOrUsernameNormalized("stella", "stella"))
                .thenReturn(java.util.Optional.of(user));
        when(profiles.findById(user.getId())).thenReturn(java.util.Optional.of(profile));
        when(sessions.save(any(AuthSessionEntity.class))).thenAnswer(call -> call.getArgument(0));

        AuthService.LoginResult result = service.login("stella", "a-long-test-password");

        assertEquals(43, result.accessToken().length());
        assertNotNull(result.expiresAt());
        assertEquals("user-id", result.user().id());
        ArgumentCaptor<AuthSessionEntity> sessionCaptor = ArgumentCaptor.forClass(AuthSessionEntity.class);
        verify(sessions).save(sessionCaptor.capture());
        assertNotEquals(result.accessToken(), sessionCaptor.getValue().getTokenHash());
    }

    @Test
    void verifiedChineseAccountCanLoginWithTheExistingCaseNormalization() {
        UserEntity user = new UserEntity("chinese-user-id", "星语庭User_1", "星语庭user_1", "person@example.com",
                "person@example.com", passwordEncoder.encode("a-long-test-password"), NOW);
        user.verifyEmail(NOW);
        UserProfileEntity profile = new UserProfileEntity(user.getId(), "星语庭User_1", NOW);
        when(users.findByEmailNormalizedOrUsernameNormalized("星语庭user_1", "星语庭user_1"))
                .thenReturn(java.util.Optional.of(user));
        when(profiles.findById(user.getId())).thenReturn(java.util.Optional.of(profile));

        AuthService.LoginResult result = service.login(" 星语庭UsEr_1 ", "a-long-test-password");

        assertEquals("chinese-user-id", result.user().id());
        assertEquals("星语庭User_1", result.user().username());
        assertTrue(result.user().emailVerified());
        assertEquals(43, result.accessToken().length());
        verify(sessions).save(any(AuthSessionEntity.class));
    }

    @Test
    void loginRejectsUnverifiedAccount() {
        UserEntity user = new UserEntity("user-id", "stella", "stella", "user@example.com",
                "user@example.com", passwordEncoder.encode("a-long-test-password"), NOW);
        when(users.findByEmailNormalizedOrUsernameNormalized("stella", "stella"))
                .thenReturn(java.util.Optional.of(user));

        ApiException exception = assertThrows(ApiException.class,
                () -> service.login("stella", "a-long-test-password"));

        assertEquals(HttpStatus.FORBIDDEN, exception.getStatus());
        assertEquals("EMAIL_NOT_VERIFIED", exception.getCode());
        verify(sessions, never()).save(any(AuthSessionEntity.class));
    }

    @Test
    void passwordResetRequestSendsAOneTimeCodeWithoutRevealingAccountExistence() {
        UserEntity user = new UserEntity("user-id", "stella", "stella", "user@example.com",
                "user@example.com", passwordEncoder.encode("a-long-test-password"), NOW);
        when(users.findByEmailNormalizedForUpdate("user@example.com")).thenReturn(java.util.Optional.of(user));
        when(resetCodes.countByUserIdAndCreatedAtAfter(anyString(), any())).thenReturn(0L);
        when(resetCodes.findFirstByUserIdOrderByCreatedAtDesc(anyString())).thenReturn(java.util.Optional.empty());

        service.requestPasswordReset(" User@Example.com ");

        ArgumentCaptor<String> codeCaptor = ArgumentCaptor.forClass(String.class);
        verify(emailDelivery).sendPasswordResetCode(anyString(), codeCaptor.capture(), anyLong());
        assertTrue(codeCaptor.getValue().matches("[0-9]{6}"));
        ArgumentCaptor<PasswordResetCodeEntity> saved = ArgumentCaptor.forClass(PasswordResetCodeEntity.class);
        verify(resetCodes).save(saved.capture());
        assertNotEquals(codeCaptor.getValue(), saved.getValue().getCodeHash());
    }

    @Test
    void unknownPasswordResetRequestDoesNotSendEmail() {
        when(users.findByEmailNormalizedForUpdate("missing@example.com")).thenReturn(java.util.Optional.empty());

        service.requestPasswordReset("missing@example.com");

        verify(emailDelivery, never()).sendPasswordResetCode(anyString(), anyString(), anyLong());
        verify(resetCodes, never()).save(any(PasswordResetCodeEntity.class));
    }

    @Test
    void validResetCodeChangesPasswordVerifiesEmailAndRevokesSessions() {
        UserEntity user = new UserEntity("user-id", "stella", "stella", "user@example.com",
                "user@example.com", passwordEncoder.encode("a-long-test-password"), NOW);
        when(users.findByEmailNormalizedForUpdate("user@example.com")).thenReturn(java.util.Optional.of(user));
        when(resetCodes.countByUserIdAndCreatedAtAfter(anyString(), any())).thenReturn(0L);
        when(resetCodes.findFirstByUserIdOrderByCreatedAtDesc(anyString())).thenReturn(java.util.Optional.empty());
        service.requestPasswordReset("user@example.com");

        ArgumentCaptor<String> deliveredCode = ArgumentCaptor.forClass(String.class);
        verify(emailDelivery).sendPasswordResetCode(anyString(), deliveredCode.capture(), anyLong());
        ArgumentCaptor<PasswordResetCodeEntity> saved = ArgumentCaptor.forClass(PasswordResetCodeEntity.class);
        verify(resetCodes).save(saved.capture());
        PasswordResetCodeEntity reset = saved.getValue();
        when(resetCodes.findFirstByUserIdAndConsumedAtIsNullOrderByCreatedAtDesc(user.getId()))
                .thenReturn(java.util.Optional.of(reset))
                .thenReturn(java.util.Optional.empty());

        assertTrue(service.resetPassword("USER@example.com", deliveredCode.getValue(), "a-new-long-password"));

        assertTrue(passwordEncoder.matches("a-new-long-password", user.getPasswordHash()));
        assertFalse(passwordEncoder.matches("a-long-test-password", user.getPasswordHash()));
        assertTrue(user.isEmailVerified());
        assertNotNull(reset.getConsumedAt());
        verify(users).save(user);
        verify(sessions).revokeAllForUser(user.getId(), NOW);
        assertFalse(service.resetPassword("user@example.com", deliveredCode.getValue(), "a-new-long-password"));
    }

    @Test
    void weakPasswordIsRejectedBeforeTouchingStorage() {
        ApiException exception = assertThrows(ApiException.class,
                () -> service.resetPassword("user@example.com", "123456", "short"));

        assertEquals(HttpStatus.BAD_REQUEST, exception.getStatus());
        assertEquals("VALIDATION", exception.getCode());
        verify(users, never()).findByEmailNormalizedForUpdate(anyString());
    }

    @Test
    void fifthIncorrectResetCodeConsumesTheChallenge() {
        UserEntity user = new UserEntity("user-id", "stella", "stella", "user@example.com",
                "user@example.com", passwordEncoder.encode("a-long-test-password"), NOW);
        PasswordResetCodeEntity reset = new PasswordResetCodeEntity("reset-id", user.getId(), "0".repeat(64),
                NOW, NOW.plus(Duration.ofMinutes(10)));
        for (int attempt = 0; attempt < 4; attempt++) reset.incrementAttempts();
        when(users.findByEmailNormalizedForUpdate("user@example.com")).thenReturn(java.util.Optional.of(user));
        when(resetCodes.findFirstByUserIdAndConsumedAtIsNullOrderByCreatedAtDesc(user.getId()))
                .thenReturn(java.util.Optional.of(reset));

        assertFalse(service.resetPassword("user@example.com", "123456", "a-new-long-password"));

        assertEquals(5, reset.getAttempts());
        assertNotNull(reset.getConsumedAt());
        verify(resetCodes).save(reset);
        verify(sessions, never()).revokeAllForUser(anyString(), any());
    }

    @Test
    void fifthIncorrectEmailCodeConsumesTheChallenge() {
        UserEntity user = new UserEntity("user-id", "stella", "stella", "user@example.com",
                "user@example.com", passwordEncoder.encode("a-long-test-password"), NOW);
        VerificationCodeEntity verification = new VerificationCodeEntity("code-id", user.getId(), "0".repeat(64),
                NOW, NOW.plus(Duration.ofMinutes(10)));
        for (int attempt = 0; attempt < 4; attempt++) verification.incrementAttempts();
        when(users.findByEmailNormalized("user@example.com")).thenReturn(java.util.Optional.of(user));
        when(codes.findFirstByUserIdAndConsumedAtIsNullOrderByCreatedAtDesc(user.getId()))
                .thenReturn(java.util.Optional.of(verification));

        assertFalse(service.verifyEmail("user@example.com", "123456"));
        assertEquals(5, verification.getAttempts());
        assertNotNull(verification.getConsumedAt());
        verify(codes).save(verification);
    }
}
