package com.stellatalk.backend.proactive;

import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import com.stellatalk.backend.proactive.ProactiveModels.ActivityRequest;
import com.stellatalk.backend.proactive.ProactiveModels.InboxView;
import com.stellatalk.backend.proactive.ProactiveModels.PolicyRequest;
import com.stellatalk.backend.proactive.ProactiveModels.PolicyView;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/me/proactive")
public class ProactiveController {
    private final ProactiveService service;
    private final AuthRateLimiter limiter;

    public ProactiveController(ProactiveService service, AuthRateLimiter limiter) {
        this.service = service;
        this.limiter = limiter;
    }

    @GetMapping
    public ResponseEntity<ApiEnvelope<List<PolicyView>>> list(Authentication authentication, HttpServletRequest request) {
        limiter.check(request, "proactive-read", 120, Duration.ofMinutes(1));
        return response(service.list(owner(authentication)));
    }

    @PutMapping("/{conversationId}")
    public ResponseEntity<ApiEnvelope<PolicyView>> save(Authentication authentication, HttpServletRequest servlet,
            @PathVariable String conversationId, @RequestBody PolicyRequest request) {
        limiter.check(servlet, "proactive-write", 120, Duration.ofMinutes(1));
        return response(service.save(owner(authentication), conversationId, request));
    }

    @PostMapping("/{conversationId}/activity")
    public ResponseEntity<ApiEnvelope<PolicyView>> activity(Authentication authentication, HttpServletRequest servlet,
            @PathVariable String conversationId, @RequestBody ActivityRequest request) {
        limiter.check(servlet, "proactive-activity", 240, Duration.ofMinutes(1));
        return response(service.activity(owner(authentication), conversationId, request));
    }

    @PostMapping("/{conversationId}/roll")
    public ResponseEntity<ApiEnvelope<PolicyView>> roll(Authentication authentication, HttpServletRequest request,
            @PathVariable String conversationId) {
        limiter.check(request, "proactive-roll", 30, Duration.ofMinutes(1));
        return response(service.roll(owner(authentication), conversationId));
    }

    @DeleteMapping("/{conversationId}")
    public ResponseEntity<Void> delete(Authentication authentication, HttpServletRequest request,
            @PathVariable String conversationId) {
        limiter.check(request, "proactive-write", 120, Duration.ofMinutes(1));
        service.delete(owner(authentication), conversationId);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).header("Pragma", "no-cache").build();
    }

    @GetMapping("/inbox")
    public ResponseEntity<ApiEnvelope<List<InboxView>>> inbox(Authentication authentication, HttpServletRequest request) {
        limiter.check(request, "proactive-inbox", 180, Duration.ofMinutes(1));
        return response(service.inbox(owner(authentication)));
    }

    @PostMapping("/inbox/{id}/read")
    public ResponseEntity<Void> read(Authentication authentication, HttpServletRequest request, @PathVariable String id) {
        limiter.check(request, "proactive-read-state", 240, Duration.ofMinutes(1));
        service.read(owner(authentication), id);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).header("Pragma", "no-cache").build();
    }

    private String owner(Authentication authentication) {
        return ((UserPrincipal) authentication.getPrincipal()).userId();
    }
    private <T> ResponseEntity<ApiEnvelope<T>> response(T data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("Pragma", "no-cache")
                .body(new ApiEnvelope<>(data));
    }
}
