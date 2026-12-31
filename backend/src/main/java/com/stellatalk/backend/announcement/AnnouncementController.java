package com.stellatalk.backend.announcement;

import static com.stellatalk.backend.announcement.AnnouncementModels.*;

import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import com.stellatalk.backend.common.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
@RequestMapping("/api/v1/announcements")
public class AnnouncementController {
    private final AnnouncementService service;
    private final AuthRateLimiter limiter;

    public AnnouncementController(AnnouncementService service, AuthRateLimiter limiter) {
        this.service = service;
        this.limiter = limiter;
    }

    @GetMapping
    public ResponseEntity<ApiEnvelope<AnnouncementPage>> list(@AuthenticationPrincipal UserPrincipal user,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size,
            HttpServletRequest request) {
        limiter.check(request, "announcement-read", 180, Duration.ofMinutes(1));
        return response(service.list(user.userId(), page, size));
    }

    @GetMapping("/{id}")
    public ResponseEntity<ApiEnvelope<Announcement>> get(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, HttpServletRequest request) {
        limiter.check(request, "announcement-read", 180, Duration.ofMinutes(1));
        return response(service.get(user.userId(), id));
    }

    @PostMapping("/{id}/read")
    public ResponseEntity<Void> read(@AuthenticationPrincipal UserPrincipal user, @PathVariable String id,
            @RequestBody(required = false) ReadRequest body, HttpServletRequest request) {
        limiter.check(request, "announcement-state", 120, Duration.ofMinutes(1));
        if (body == null) service.read(user.userId(), id);
        else {
            if (body.publicationVersion() == null)
                throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "请提供已阅读的公告版本。");
            service.read(user.userId(), id, body.publicationVersion());
        }
        return empty();
    }

    @PostMapping("/read-all")
    public ResponseEntity<Void> readAll(@AuthenticationPrincipal UserPrincipal user, HttpServletRequest request) {
        limiter.check(request, "announcement-state", 120, Duration.ofMinutes(1));
        service.readAll(user.userId());
        return empty();
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<com.stellatalk.backend.common.ApiExceptionHandler.ApiErrorResponse> invalidParameters() {
        return new com.stellatalk.backend.common.ApiExceptionHandler().handleApiException(
                new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "分页参数无效。"));
    }

    static <T> ResponseEntity<ApiEnvelope<T>> response(T data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("Pragma", "no-cache")
                .body(new ApiEnvelope<>(data));
    }
    static ResponseEntity<Void> empty() {
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).header("Pragma", "no-cache").build();
    }
}
