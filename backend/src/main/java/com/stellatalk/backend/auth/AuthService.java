package com.stellatalk.backend.auth;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.config.AuthProperties;
import com.stellatalk.backend.profile.UserView;
import com.stellatalk.backend.user.UserEntity;
import com.stellatalk.backend.user.UserProfileEntity;
import com.stellatalk.backend.user.UserProfileRepository;
import com.stellatalk.backend.user.UserRepository;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Locale;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuthService {
    private static final String GENERIC_REGISTRATION_MESSAGE = "如果账号信息可用，验证邮件会发送到对应邮箱。";
    private static final String INVALID_CODE_MESSAGE = "验证码无效或已过期。";
    private final UserRepository users;
    private final UserProfileRepository profiles;
    private final VerificationCodeRepository codes;
    private final PasswordResetCodeRepository resetCodes;
    private final AuthSessionRepository sessions;
    private final PasswordEncoder passwordEncoder;
    private final EmailDelivery emailDelivery;
    private final AuthProperties properties;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();
    private final String dummyPasswordHash;

    public AuthService(UserRepository users, UserProfileRepository profiles, VerificationCodeRepository codes,
            PasswordResetCodeRepository resetCodes, AuthSessionRepository sessions, PasswordEncoder passwordEncoder,
            EmailDelivery emailDelivery, AuthProperties properties, Clock clock) {
        this.users = users;
        this.profiles = profiles;
        this.codes = codes;
        this.resetCodes = resetCodes;
        this.sessions = sessions;
        this.passwordEncoder = passwordEncoder;
        this.emailDelivery = emailDelivery;
        this.properties = properties;
        this.clock = clock;
        if (properties.codePepper() == null || properties.codePepper().getBytes(StandardCharsets.UTF_8).length < 32) {
            throw new IllegalStateException("AUTH_CODE_PEPPER must contain at least 32 bytes");
        }
        this.dummyPasswordHash = passwordEncoder.encode(UUID.randomUUID().toString());
    }

    @Transactional
    public String register(String username, String email, String password, String displayName) {
        UsernamePolicy.requireValid(username);
        String cleanUsername = username.trim();
        String usernameNormalized = cleanUsername.toLowerCase(Locale.ROOT);
        String cleanEmail = email.trim();
        String emailNormalized = cleanEmail.toLowerCase(Locale.ROOT);
        PasswordPolicy.requireValid(password);
        if (users.existsByUsernameNormalized(usernameNormalized)) {
            throw new ApiException(HttpStatus.CONFLICT, "USERNAME_TAKEN", "该用户名已被使用，请换一个。" );
        }
        if (users.existsByEmailNormalized(emailNormalized)) {
            throw new ApiException(HttpStatus.CONFLICT, "EMAIL_TAKEN", "该邮箱已注册，可直接登录或找回密码。" );
        }

        Instant now = Instant.now(clock);
        String userId = UUID.randomUUID().toString();
        UserEntity user = users.save(new UserEntity(userId, cleanUsername, usernameNormalized, cleanEmail,
                emailNormalized, passwordEncoder.encode(password), now));
        String initialDisplayName = displayName == null || displayName.isBlank() ? cleanUsername : displayName.trim();
        profiles.save(new UserProfileEntity(user.getId(), initialDisplayName, now));
        issueVerificationCode(user, now);
        return GENERIC_REGISTRATION_MESSAGE;
    }

    @Transactional
    public boolean verifyEmail(String email, String code) {
        String normalizedEmail = normalize(email);
        UserEntity user = users.findByEmailNormalized(normalizedEmail).orElse(null);
        if (user == null || user.isEmailVerified()) return false;

        Instant now = Instant.now(clock);
        VerificationCodeEntity verification = codes
                .findFirstByUserIdAndConsumedAtIsNullOrderByCreatedAtDesc(user.getId()).orElse(null);
        if (verification == null) return false;
        if (!verification.getExpiresAt().isAfter(now)
                || verification.getAttempts() >= properties.verificationMaxAttempts()) {
            verification.consume(now);
            codes.save(verification);
            return false;
        }

        byte[] submitted = hex(codeHash(user.getId(), code));
        byte[] stored = hex(verification.getCodeHash());
        if (!MessageDigest.isEqual(submitted, stored)) {
            verification.incrementAttempts();
            if (verification.getAttempts() >= properties.verificationMaxAttempts()) verification.consume(now);
            codes.save(verification);
            return false;
        }

        verification.consume(now);
        user.verifyEmail(now);
        codes.save(verification);
        codes.consumeActiveForUser(user.getId(), now);
        users.save(user);
        return true;
    }

    @Transactional
    public void resendVerification(String email) {
        UserEntity user = users.findByEmailNormalizedForUpdate(normalize(email)).orElse(null);
        if (user == null || user.isEmailVerified()) return;
        issueVerificationCode(user, Instant.now(clock));
    }

    /**
     * Always behaves as though the address exists. Unverified accounts can also use
     * this flow: receiving the code proves mailbox ownership, so a successful reset
     * verifies the email as well.
     */
    @Transactional
    public void requestPasswordReset(String email) {
        UserEntity user = users.findByEmailNormalizedForUpdate(normalize(email)).orElse(null);
        if (user == null) return;
        issuePasswordResetCode(user, Instant.now(clock));
    }

    @Transactional
    public boolean resetPassword(String email, String code, String newPassword) {
        PasswordPolicy.requireValid(newPassword);
        UserEntity user = users.findByEmailNormalizedForUpdate(normalize(email)).orElse(null);
        if (user == null) return false;

        Instant now = Instant.now(clock);
        PasswordResetCodeEntity reset = resetCodes
                .findFirstByUserIdAndConsumedAtIsNullOrderByCreatedAtDesc(user.getId()).orElse(null);
        if (reset == null) return false;
        if (!reset.getExpiresAt().isAfter(now)
                || reset.getAttempts() >= properties.verificationMaxAttempts()) {
            reset.consume(now);
            resetCodes.save(reset);
            return false;
        }

        byte[] submitted = hex(codeHash("password-reset:" + user.getId(), code));
        byte[] stored = hex(reset.getCodeHash());
        if (!MessageDigest.isEqual(submitted, stored)) {
            reset.incrementAttempts();
            if (reset.getAttempts() >= properties.verificationMaxAttempts()) reset.consume(now);
            resetCodes.save(reset);
            return false;
        }

        reset.consume(now);
        resetCodes.save(reset);
        resetCodes.consumeActiveForUser(user.getId(), now);
        user.resetPassword(passwordEncoder.encode(newPassword), now);
        users.save(user);
        // Removing every existing session is the point of a reset: a compromised
        // token must not survive the account owner regaining control.
        sessions.revokeAllForUser(user.getId(), now);
        return true;
    }

    @Transactional
    public LoginResult login(String identifier, String password) {
        // BCrypt silently ignores bytes past 72; reject them before verification so a
        // longer value can never be accepted through truncation.
        if (PasswordPolicy.exceedsByteLimit(password)) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "用户名、邮箱或密码不正确。" );
        }
        String normalizedIdentifier = normalize(identifier);
        UserEntity user = users.findByEmailNormalizedOrUsernameNormalized(
                normalizedIdentifier, normalizedIdentifier).orElse(null);
        String hash = user == null ? dummyPasswordHash : user.getPasswordHash();
        boolean passwordMatches = passwordEncoder.matches(password, hash);
        if (user == null || !passwordMatches) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "用户名、邮箱或密码不正确。" );
        }
        if (!user.isEmailVerified()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "EMAIL_NOT_VERIFIED", "请先完成邮箱验证。" );
        }

        Instant now = Instant.now(clock);
        Instant expiresAt = now.plus(properties.sessionTtl());
        byte[] tokenBytes = new byte[32];
        random.nextBytes(tokenBytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(tokenBytes);
        sessions.save(new AuthSessionEntity(UUID.randomUUID().toString(), user.getId(), sha256Hex(token), now, expiresAt));
        UserProfileEntity profile = profiles.findById(user.getId()).orElseThrow();
        return new LoginResult(token, expiresAt, UserView.from(user, profile));
    }

    @Transactional
    public void logout(String rawToken) {
        String tokenHash = sha256Hex(rawToken);
        sessions.findByTokenHashAndRevokedAtIsNullAndExpiresAtAfter(tokenHash, Instant.now(clock))
                .ifPresent(session -> {
                    session.revoke(Instant.now(clock));
                    sessions.save(session);
                });
    }

    private void issueVerificationCode(UserEntity user, Instant now) {
        Instant hourAgo = now.minusSeconds(3600);
        if (codes.countByUserIdAndCreatedAtAfter(user.getId(), hourAgo) >= properties.verificationMaxPerHour()) return;
        VerificationCodeEntity latest = codes.findFirstByUserIdOrderByCreatedAtDesc(user.getId()).orElse(null);
        if (latest != null && latest.getCreatedAt() != null
                && latest.getCreatedAt().plus(properties.verificationResendCooldown()).isAfter(now)) return;

        codes.consumeActiveForUser(user.getId(), now);
        String value = String.format(Locale.ROOT, "%06d", random.nextInt(1_000_000));
        codes.save(new VerificationCodeEntity(UUID.randomUUID().toString(), user.getId(),
                codeHash(user.getId(), value), now, now.plus(properties.verificationTtl())));
        try {
            emailDelivery.sendVerificationCode(user.getEmail(), value, properties.verificationTtl().toMinutes());
        } catch (RuntimeException exception) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "EMAIL_DELIVERY_FAILED", "验证邮件暂时无法发送，请稍后重试。" );
        }
    }

    private void issuePasswordResetCode(UserEntity user, Instant now) {
        Instant hourAgo = now.minusSeconds(3600);
        if (resetCodes.countByUserIdAndCreatedAtAfter(user.getId(), hourAgo)
                >= properties.verificationMaxPerHour()) return;
        PasswordResetCodeEntity latest = resetCodes.findFirstByUserIdOrderByCreatedAtDesc(user.getId()).orElse(null);
        if (latest != null && latest.getCreatedAt() != null
                && latest.getCreatedAt().plus(properties.verificationResendCooldown()).isAfter(now)) return;

        resetCodes.consumeActiveForUser(user.getId(), now);
        String value = String.format(Locale.ROOT, "%06d", random.nextInt(1_000_000));
        resetCodes.save(new PasswordResetCodeEntity(UUID.randomUUID().toString(), user.getId(),
                codeHash("password-reset:" + user.getId(), value), now, now.plus(properties.verificationTtl())));
        try {
            emailDelivery.sendPasswordResetCode(user.getEmail(), value, properties.verificationTtl().toMinutes());
        } catch (RuntimeException exception) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "EMAIL_DELIVERY_FAILED", "验证邮件暂时无法发送，请稍后重试。" );
        }
    }

    private String codeHash(String userId, String code) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(properties.codePepper().getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal((userId + ":" + code).getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.GeneralSecurityException exception) {
            throw new IllegalStateException("HMAC-SHA256 is unavailable", exception);
        }
    }

    private static byte[] hex(String value) {
        try {
            return HexFormat.of().parseHex(value);
        } catch (IllegalArgumentException exception) {
            return new byte[0];
        }
    }

    private static String sha256Hex(String value) {
        return HexFormat.of().formatHex(SessionAuthenticationFilter.sha256(value));
    }

    private static String normalize(String value) {
        return value.trim().toLowerCase(Locale.ROOT);
    }

    public record LoginResult(String accessToken, Instant expiresAt, UserView user) { }
}
