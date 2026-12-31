package com.stellatalk.backend.catalog;

import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.common.ApiExceptionHandler;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
@RequestMapping("/api/v1/admin/catalog/{kind}")
public class AdminContentCatalogController {
    public record Revision(Long revision) { }
    private final ContentCatalogService service;
    private final AuthRateLimiter limiter;
    public AdminContentCatalogController(ContentCatalogService service, AuthRateLimiter limiter) { this.service = service; this.limiter = limiter; }
    @GetMapping
    public ResponseEntity<ApiEnvelope<List<ContentCatalogService.Item>>> list(@PathVariable String kind, HttpServletRequest request) {
        limit(request, false); return response(service.list(kind));
    }
    @PostMapping
    public ResponseEntity<ApiEnvelope<ContentCatalogService.Item>> create(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String kind, @RequestBody ContentCatalogService.Input body, HttpServletRequest request) {
        limit(request, true); return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).body(new ApiEnvelope<>(service.create(user.userId(), kind, body)));
    }
    @PutMapping("/{id}")
    public ResponseEntity<ApiEnvelope<ContentCatalogService.Item>> update(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String kind, @PathVariable String id, @RequestBody ContentCatalogService.Input body, HttpServletRequest request) {
        limit(request, true); return response(service.update(user.userId(), kind, id, body));
    }
    @PostMapping("/{id}/{action:publish|withdraw}")
    public ResponseEntity<ApiEnvelope<ContentCatalogService.Item>> transition(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String kind, @PathVariable String id, @PathVariable String action, @RequestBody Revision body, HttpServletRequest request) {
        limit(request, true); return response(service.transition(user.userId(), kind, id, action, body == null ? null : body.revision()));
    }
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@AuthenticationPrincipal UserPrincipal user, @PathVariable String kind,
            @PathVariable String id, @RequestParam Long revision, HttpServletRequest request) {
        limit(request, true); service.transition(user.userId(), kind, id, "delete", revision); return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }
    private void limit(HttpServletRequest request, boolean write) { limiter.check(request, write ? "admin-catalog-write" : "admin-catalog-read", write ? 60 : 180, Duration.ofMinutes(1)); }
    private static <T> ResponseEntity<ApiEnvelope<T>> response(T value) { return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new ApiEnvelope<>(value)); }
    @ExceptionHandler({MethodArgumentTypeMismatchException.class, org.springframework.web.bind.MissingServletRequestParameterException.class})
    public ResponseEntity<ApiExceptionHandler.ApiErrorResponse> invalid() {
        return new ApiExceptionHandler().handleApiException(new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "内容版本参数无效，请刷新列表。"));
    }
}
