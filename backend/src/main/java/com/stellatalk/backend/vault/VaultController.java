package com.stellatalk.backend.vault;

import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/me/vault")
public class VaultController {
    private final VaultService service;
    private final AuthRateLimiter limiter;
    public VaultController(VaultService service, AuthRateLimiter limiter) {
        this.service = service;
        this.limiter = limiter;

    }
    @GetMapping
    public ResponseEntity<ApiEnvelope<List<VaultService.EntryView>>> list(Authentication authentication,
            HttpServletRequest request) {
        limiter.check(request, "vault-read", 60, Duration.ofMinutes(1));
        return response(service.list(owner(authentication)));
    }
    @PutMapping("/{kind}/{id}")
    public ResponseEntity<ApiEnvelope<VaultService.EntryView>> upsert(Authentication authentication,
            HttpServletRequest servletRequest, @PathVariable String kind, @PathVariable String id,
            @RequestBody VaultService.UpsertRequest request) {
        limiter.check(servletRequest, "vault-write", 600, Duration.ofMinutes(1));
        return response(service.upsert(owner(authentication), kind, id, request));
    }
    @DeleteMapping("/{kind}/{id}")
    public ResponseEntity<ApiEnvelope<VaultService.EntryView>> delete(Authentication authentication,
            HttpServletRequest servletRequest, @PathVariable String kind, @PathVariable String id,
            @RequestParam long version) {
        limiter.check(servletRequest, "vault-write", 600, Duration.ofMinutes(1));
        return response(service.delete(owner(authentication), kind, id, version));
    }
    private String owner(Authentication authentication) {
        return ((UserPrincipal) authentication.getPrincipal()).userId();
    }
    private <T> ResponseEntity<ApiEnvelope<T>> response(T data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("Pragma", "no-cache")
                .body(new ApiEnvelope<>(data));
    }
}
