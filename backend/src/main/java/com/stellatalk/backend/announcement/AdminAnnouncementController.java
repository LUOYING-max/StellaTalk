package com.stellatalk.backend.announcement;

import static com.stellatalk.backend.announcement.AnnouncementModels.*;

import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
@RequestMapping("/api/v1/admin/announcements")
public class AdminAnnouncementController {
    private final AnnouncementService service;
    private final AuthRateLimiter limiter;

    public AdminAnnouncementController(AnnouncementService service, AuthRateLimiter limiter) {
        this.service = service;
        this.limiter = limiter;
    }

    @GetMapping
    public ResponseEntity<ApiEnvelope<AdminPage>> list(@RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size, HttpServletRequest request) {
        limiter.check(request, "admin-announcement-read", 180, Duration.ofMinutes(1));
        return AnnouncementController.response(service.adminList(page, size));
    }

    @PostMapping
    public ResponseEntity<ApiEnvelope<AdminAnnouncement>> create(@AuthenticationPrincipal UserPrincipal user,
            @RequestBody SaveRequest body, HttpServletRequest request) {
        limitWrite(request);
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
                .header("Pragma", "no-cache").body(new ApiEnvelope<>(service.create(user.userId(), body)));
    }

    @PutMapping("/{id}")
    public ResponseEntity<ApiEnvelope<AdminAnnouncement>> update(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, @RequestBody SaveRequest body, HttpServletRequest request) {
        limitWrite(request);
        return AnnouncementController.response(service.update(user.userId(), id, body));
    }

    @PostMapping("/{id}/publish")
    public ResponseEntity<ApiEnvelope<AdminAnnouncement>> publish(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, HttpServletRequest request) {
        limitWrite(request);
        return AnnouncementController.response(service.publish(user.userId(), id));
    }

    @PostMapping("/{id}/withdraw")
    public ResponseEntity<ApiEnvelope<AdminAnnouncement>> withdraw(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, HttpServletRequest request) {
        limitWrite(request);
        return AnnouncementController.response(service.withdraw(user.userId(), id));
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<com.stellatalk.backend.common.ApiExceptionHandler.ApiErrorResponse> invalidParameters() {
        return new com.stellatalk.backend.common.ApiExceptionHandler().handleApiException(
                new com.stellatalk.backend.common.ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "分页参数无效。"));
    }

    private void limitWrite(HttpServletRequest request) {
        limiter.check(request, "admin-announcement-write", 60, Duration.ofMinutes(1));
    }
}
