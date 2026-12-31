package com.stellatalk.backend.feedback;

import static com.stellatalk.backend.feedback.FeedbackModels.*;

import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.common.ApiExceptionHandler;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
@RequestMapping("/api/v1/admin/feedback")
public class AdminFeedbackController {
    private final FeedbackService service;
    private final AuthRateLimiter limiter;

    public AdminFeedbackController(FeedbackService service, AuthRateLimiter limiter) {
        this.service = service;
        this.limiter = limiter;
    }

    @GetMapping
    public ResponseEntity<ApiEnvelope<FeedbackPage>> list(@AuthenticationPrincipal UserPrincipal user,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size,
            HttpServletRequest request) {
        limiter.check(request, "admin-feedback-read", 180, Duration.ofMinutes(1));
        return FeedbackController.response(service.adminList(user.userId(), page, size));
    }

    @GetMapping("/{id}")
    public ResponseEntity<ApiEnvelope<FeedbackDetail>> get(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "50") int size, HttpServletRequest request) {
        limiter.check(request, "admin-feedback-read", 180, Duration.ofMinutes(1));
        return FeedbackController.response(service.adminGet(user.userId(), id, page, size));
    }

    @GetMapping("/attachments/{id}")
    public ResponseEntity<ApiEnvelope<Map<String, String>>> attachment(
            @AuthenticationPrincipal UserPrincipal user, @PathVariable String id,
            HttpServletRequest request) {
        limiter.check(request, "admin-feedback-read", 180, Duration.ofMinutes(1));
        return FeedbackController.response(service.adminAttachment(user.userId(), id));
    }

    @PostMapping("/{id}/messages")
    public ResponseEntity<ApiEnvelope<FeedbackMessage>> message(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, @RequestBody MessageRequest body, HttpServletRequest request) {
        limiter.check(request, "admin-feedback-write", 60, Duration.ofMinutes(1));
        return FeedbackController.response(service.adminMessage(user.userId(), id, body));
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ApiExceptionHandler.ApiErrorResponse> invalidParameters() {
        return new ApiExceptionHandler().handleApiException(new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "分页参数无效。"));
    }
}
