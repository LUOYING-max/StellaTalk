package com.stellatalk.backend.admin;

import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.common.ApiEnvelope;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import com.stellatalk.backend.common.ApiExceptionHandler.ApiError;
import com.stellatalk.backend.common.ApiExceptionHandler.ApiErrorResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.time.Instant;

@RestController
@RequestMapping("/api/v1/admin")
public class AdminController {
    private final AdminService service;
    private final AdminGrantService grants;
    private final AuthRateLimiter limiter;
    private final AdminAccessService access;
    private final AdminDeviceSessionService devices;

    public AdminController(AdminService service, AdminGrantService grants, AuthRateLimiter limiter, AdminAccessService access,
            AdminDeviceSessionService devices) {
        this.service = service;
        this.grants = grants;
        this.limiter = limiter;
        this.access = access;
        this.devices = devices;
    }

    @PostMapping("/unlock")
    public ApiEnvelope<Unlocked> unlock(@AuthenticationPrincipal UserPrincipal user,
            @RequestHeader("Authorization") String authorization, HttpServletRequest servletRequest,
            @Valid @RequestBody UnlockRequest request) {
        limiter.check(servletRequest, "admin-unlock", 5, Duration.ofMinutes(15));
        AdminGrantService.IssuedGrant grant = grants.unlock(user.userId(), authorization, request.key());
        AdminDeviceSessionService.DeviceCredential device = Boolean.TRUE.equals(request.rememberDevice())
                ? devices.remember(user.userId(), authorization, grant.grantToken()) : null;
        return new ApiEnvelope<>(new Unlocked(grant.grantToken(), grant.expiresAt(), service.me(user.userId()),
                device == null ? null : device.accessToken(), device == null ? null : device.refreshToken()));
    }

    @PostMapping("/resume")
    public ApiEnvelope<Unlocked> resume(@RequestHeader(value = "Authorization", required = false) String authorization,
            HttpServletRequest servletRequest, @Valid @RequestBody ResumeRequest request) {
        limiter.check(servletRequest, "admin-resume", 30, Duration.ofMinutes(15));
        var result = devices.resume(request.refreshToken(), authorization);
        return new ApiEnvelope<>(new Unlocked(result.grantToken(), result.expiresAt(), service.me(result.userId()),
                result.accessToken(), result.refreshToken()));
    }

    @PostMapping("/device-session/logout")
    public ResponseEntity<Void> logoutDevice(HttpServletRequest servletRequest, @Valid @RequestBody ResumeRequest request) {
        limiter.check(servletRequest, "admin-device-logout", 30, Duration.ofMinutes(15));
        devices.logout(request.refreshToken());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/lock")
    public ResponseEntity<Void> lock(@AuthenticationPrincipal UserPrincipal user,
            @RequestHeader("Authorization") String authorization,
            @RequestHeader(value = "X-Admin-Grant", required = false) String grant) {
        grants.lock(user.userId(), authorization, grant);
        devices.forget(user.userId(), authorization);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/me")
    public ApiEnvelope<AdminService.Administrator> me(@AuthenticationPrincipal UserPrincipal user) {
        return new ApiEnvelope<>(service.me(user.userId()));
    }

    @GetMapping("/overview")
    public ApiEnvelope<AdminService.Overview> overview(@RequestParam(defaultValue = "7") int days) {
        return new ApiEnvelope<>(service.overview(days));
    }

    @GetMapping("/users")
    public ApiEnvelope<AdminService.UserPage> users(@RequestParam(defaultValue = "") String q,
            @RequestParam(defaultValue = "all") String verification,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size) {
        return new ApiEnvelope<>(service.users(q, verification, page, size));
    }

    @PostMapping("/users/{userId}/administrator")
    public ResponseEntity<ApiEnvelope<AdminAccessService.GrantedAdministrator>> grantAdministrator(
            @AuthenticationPrincipal UserPrincipal actor, @PathVariable String userId) {
        var result = access.grant(actor.userId(), userId);
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(org.springframework.http.CacheControl.noStore())
                .body(new ApiEnvelope<>(result));
    }

    @DeleteMapping("/users/{userId}/administrator")
    public ResponseEntity<Void> revokeAdministrator(@AuthenticationPrincipal UserPrincipal actor, @PathVariable String userId) {
        access.revoke(actor.userId(), userId);
        return ResponseEntity.noContent().build();
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ApiErrorResponse> invalidParameters() {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(new ApiErrorResponse(new ApiError(
                "VALIDATION", "请检查统计范围和分页参数。", false, java.util.UUID.randomUUID().toString(), java.util.List.of())));
    }

    public record UnlockRequest(@NotBlank @Size(max = 256) String key, Boolean rememberDevice) {
        @Override public String toString() { return "UnlockRequest[key=[REDACTED], rememberDevice=" + rememberDevice + "]"; }
    }
    public record ResumeRequest(@NotBlank @Size(min = 43, max = 43)
                               @jakarta.validation.constraints.Pattern(regexp = "[A-Za-z0-9_-]{43}") String refreshToken) {
        @Override public String toString() { return "ResumeRequest[refreshToken=[REDACTED]]"; }
    }
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    public record Unlocked(String grantToken, Instant expiresAt, AdminService.Administrator administrator,
                           String accessToken, String refreshToken) {
        @Override public String toString() { return "Unlocked[administrator=" + administrator + ", credentials=[REDACTED]]"; }
    }
}
