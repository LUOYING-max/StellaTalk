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
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
@RequestMapping("/api/v1/me/feedback")
public class FeedbackController {
    private final FeedbackService service;
    private final AuthRateLimiter limiter;

    public FeedbackController(FeedbackService service, AuthRateLimiter limiter) {
        this.service = service;
        this.limiter = limiter;
    }

    @GetMapping
    public ResponseEntity<ApiEnvelope<FeedbackPage>> list(@AuthenticationPrincipal UserPrincipal user,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size,
            HttpServletRequest request) {
        limitRead(request);
        return response(service.list(user.userId(), page, size));
    }

    @GetMapping("/conversation")
    public ResponseEntity<ApiEnvelope<FeedbackConversation>> conversation(
            @AuthenticationPrincipal UserPrincipal user, @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "50") int size, HttpServletRequest request) {
        limitRead(request);
        return response(service.conversation(user.userId(), page, size));
    }

    @GetMapping("/attachments/{id}")
    public ResponseEntity<ApiEnvelope<Map<String, String>>> attachment(
            @AuthenticationPrincipal UserPrincipal user, @PathVariable String id,
            HttpServletRequest request) {
        limitRead(request);
        return response(service.attachment(user.userId(), id));
    }

    @PostMapping
    public ResponseEntity<ApiEnvelope<FeedbackDetail>> create(@AuthenticationPrincipal UserPrincipal user,
            @RequestBody MessageRequest body, HttpServletRequest request) {
        limitWrite(request);
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).header("Pragma", "no-cache")
                .body(new ApiEnvelope<>(service.create(user.userId(), body)));
    }

    @GetMapping("/{id}")
    public ResponseEntity<ApiEnvelope<FeedbackDetail>> get(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "50") int size, HttpServletRequest request) {
        limitRead(request);
        return response(service.get(user.userId(), id, page, size));
    }

    @PostMapping("/{id}/messages")
    public ResponseEntity<ApiEnvelope<FeedbackMessage>> message(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, @RequestBody MessageRequest body, HttpServletRequest request) {
        limitWrite(request);
        return response(service.message(user.userId(), id, body));
    }

    @PostMapping("/{id}/read")
    public ResponseEntity<Void> read(@AuthenticationPrincipal UserPrincipal user, @PathVariable String id,
            @RequestBody ReadRequest body, HttpServletRequest request) {
        limiter.check(request, "feedback-state", 120, Duration.ofMinutes(1));
        service.read(user.userId(), id, body);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).header("Pragma", "no-cache").build();
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ApiExceptionHandler.ApiErrorResponse> invalidParameters() {
        return new ApiExceptionHandler().handleApiException(new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "分页参数无效。"));
    }

    private void limitRead(HttpServletRequest request) { limiter.check(request, "feedback-read", 180, Duration.ofMinutes(1)); }
    private void limitWrite(HttpServletRequest request) { limiter.check(request, "feedback-write", 30, Duration.ofMinutes(1)); }
    static <T> ResponseEntity<ApiEnvelope<T>> response(T value) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("Pragma", "no-cache").body(new ApiEnvelope<>(value));
    }
}
