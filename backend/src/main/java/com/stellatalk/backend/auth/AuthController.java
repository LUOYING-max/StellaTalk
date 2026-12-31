package com.stellatalk.backend.auth;

import com.stellatalk.backend.common.ApiEnvelope;
import com.stellatalk.backend.common.ApiException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.Duration;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {
    private final AuthService authService;
    private final AuthRateLimiter rateLimiter;

    public AuthController(AuthService authService, AuthRateLimiter rateLimiter) {
        this.authService = authService;
        this.rateLimiter = rateLimiter;
    }

    @PostMapping("/register")
    public ResponseEntity<ApiEnvelope<RegistrationAccepted>> register(HttpServletRequest servletRequest,
            @Valid @RequestBody RegisterRequest request) {
        rateLimiter.check(servletRequest, "register", 8, Duration.ofMinutes(15));
        String message = authService.register(request.username(), request.email(), request.password(), request.displayName());
        return ResponseEntity.accepted().body(new ApiEnvelope<>(new RegistrationAccepted(message)));
    }

    @PostMapping("/verify-email")
    public ApiEnvelope<VerificationResult> verifyEmail(HttpServletRequest servletRequest,
            @Valid @RequestBody VerifyEmailRequest request) {
        rateLimiter.check(servletRequest, "verify", 15, Duration.ofMinutes(15));
        if (!authService.verifyEmail(request.email(), request.code())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_CODE", "验证码无效或已过期。" );
        }
        return new ApiEnvelope<>(new VerificationResult(true));
    }

    @PostMapping("/resend-verification")
    public ResponseEntity<ApiEnvelope<RegistrationAccepted>> resend(HttpServletRequest servletRequest,
            @Valid @RequestBody ResendVerificationRequest request) {
        rateLimiter.check(servletRequest, "resend", 5, Duration.ofMinutes(15));
        authService.resendVerification(request.email());
        return ResponseEntity.accepted().body(new ApiEnvelope<>(
                new RegistrationAccepted("如果账号需要验证，验证码会发送到对应邮箱。")));
    }

    @PostMapping("/forgot-password")
    public ResponseEntity<ApiEnvelope<RegistrationAccepted>> forgotPassword(HttpServletRequest servletRequest,
            @Valid @RequestBody ForgotPasswordRequest request) {
        rateLimiter.check(servletRequest, "forgot-password", 5, Duration.ofMinutes(15));
        authService.requestPasswordReset(request.email());
        return ResponseEntity.accepted().body(new ApiEnvelope<>(
                new RegistrationAccepted("如果账号信息可用，密码重置验证码会发送到对应邮箱。")));
    }

    @PostMapping("/reset-password")
    public ApiEnvelope<PasswordResetResult> resetPassword(HttpServletRequest servletRequest,
            @Valid @RequestBody ResetPasswordRequest request) {
        rateLimiter.check(servletRequest, "reset-password", 15, Duration.ofMinutes(15));
        if (!authService.resetPassword(request.email(), request.code(), request.newPassword())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_CODE", "验证码无效或已过期。" );
        }
        return new ApiEnvelope<>(new PasswordResetResult(true));
    }

    @PostMapping("/login")
    public ApiEnvelope<LoginResponse> login(HttpServletRequest servletRequest,
            @Valid @RequestBody LoginRequest request) {
        rateLimiter.check(servletRequest, "login", 20, Duration.ofMinutes(15));
        AuthService.LoginResult result = authService.login(request.identifier(), request.password());
        return new ApiEnvelope<>(new LoginResponse(result.accessToken(), "Bearer", result.expiresAt(), result.user()));
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(Authentication authentication,
            @RequestHeader("Authorization") String authorization) {
        if (authentication == null || authorization == null || !authorization.startsWith("Bearer ")) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "SESSION_EXPIRED", "请登录后继续。" );
        }
        authService.logout(authorization.substring(7).trim());
        return ResponseEntity.noContent().build();
    }

    public record RegisterRequest(
            @NotBlank @Pattern(regexp = UsernamePolicy.REGEXP) String username,
            @NotBlank @Email @Size(max = 254) String email,
            @NotBlank String password,
            @Size(max = 40) String displayName) { }

    public record VerifyEmailRequest(
            @NotBlank @Email @Size(max = 254) String email,
            @NotBlank @Pattern(regexp = "[0-9]{6}") String code) { }

    public record ResendVerificationRequest(@NotBlank @Email @Size(max = 254) String email) { }

    public record ForgotPasswordRequest(@NotBlank @Email @Size(max = 254) String email) { }

    public record ResetPasswordRequest(
            @NotBlank @Email @Size(max = 254) String email,
            @NotBlank @Pattern(regexp = "[0-9]{6}") String code,
            @NotBlank String newPassword) { }

    public record LoginRequest(
            @NotBlank @Size(max = 254) String identifier,
            @NotBlank String password) { }

    public record RegistrationAccepted(String message) { }
    public record VerificationResult(boolean verified) { }
    public record PasswordResetResult(boolean reset) { }
    public record LoginResponse(String accessToken, String tokenType, Instant expiresAt,
            com.stellatalk.backend.profile.UserView user) { }
}
