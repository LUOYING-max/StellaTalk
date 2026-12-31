package com.stellatalk.backend.media;

import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.common.ApiExceptionHandler;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.Base64;
import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/** All endpoints inherit the existing server-side, account-bound AdminGrant gate. */
@RestController
@RequestMapping("/api/v1/admin/sticker-packs")
public class StickerPackController {
    private final StickerPackService service;
    private final AuthRateLimiter limiter;
    public StickerPackController(StickerPackService service, AuthRateLimiter limiter) { this.service = service; this.limiter = limiter; }
    @GetMapping public ResponseEntity<ApiEnvelope<StickerPackModels.Page>> list(
            @RequestParam(defaultValue="") String q, @RequestParam(defaultValue="") String status,
            @RequestParam(defaultValue="0") int page, @RequestParam(defaultValue="24") int size, HttpServletRequest request) {
        limit(request, false); return response(service.list(q, status, page, size));
    }
    @GetMapping("/{id}") public ResponseEntity<ApiEnvelope<StickerPackModels.Detail>> get(@PathVariable String id, HttpServletRequest request) {
        limit(request, false); return response(service.get(id));
    }
    @PostMapping public ResponseEntity<ApiEnvelope<StickerPackModels.Detail>> create(@AuthenticationPrincipal UserPrincipal user,
            @RequestBody StickerPackModels.Input body, HttpServletRequest request) {
        limit(request, true); return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).body(new ApiEnvelope<>(service.create(user.userId(), body)));
    }
    @PutMapping("/{id}") public ResponseEntity<ApiEnvelope<StickerPackModels.Detail>> update(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, @RequestBody StickerPackModels.Input body, HttpServletRequest request) {
        limit(request, true); return response(service.update(user.userId(), id, body));
    }
    @PostMapping("/{id}/items") public ResponseEntity<ApiEnvelope<StickerPackModels.Detail>> add(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, @RequestBody StickerPackModels.Upload body, HttpServletRequest request) {
        limit(request, true); return response(service.add(user.userId(), id, body));
    }
    @DeleteMapping("/{id}/items/{itemId}") public ResponseEntity<ApiEnvelope<StickerPackModels.Detail>> remove(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, @PathVariable String itemId, @RequestParam Long revision, HttpServletRequest request) {
        limit(request, true); return response(service.remove(user.userId(), id, itemId, revision));
    }
    @GetMapping("/{id}/items/{itemId}/content") public ResponseEntity<ApiEnvelope<Map<String, String>>> content(
            @PathVariable String id, @PathVariable String itemId, HttpServletRequest request) {
        limit(request, false); var image = service.content(id, itemId);
        return response(Map.of("dataUrl", "data:" + image.mimeType() + ";base64," + Base64.getEncoder().encodeToString(image.bytes())));
    }
    @PostMapping("/{id}/publish") public ResponseEntity<ApiEnvelope<StickerPackModels.Detail>> publish(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, @RequestBody AdminMediaModels.RevisionRequest body, HttpServletRequest request) {
        limit(request, true); return response(service.publish(user.userId(), id, body == null ? null : body.revision()));
    }
    @PostMapping("/{id}/withdraw") public ResponseEntity<ApiEnvelope<StickerPackModels.Detail>> withdraw(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, @RequestBody AdminMediaModels.RevisionRequest body, HttpServletRequest request) {
        limit(request, true); return response(service.withdraw(user.userId(), id, body == null ? null : body.revision()));
    }
    @DeleteMapping("/{id}") public ResponseEntity<Void> delete(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String id, @RequestParam Long revision, HttpServletRequest request) {
        limit(request, true); service.delete(user.userId(), id, revision); return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }
    private void limit(HttpServletRequest request, boolean write) {
        // One 200-image batch must fit without requiring automatic rate-limit retries.
        limiter.check(request, write ? "admin-sticker-pack-write" : "admin-sticker-pack-read", write ? 240 : 300, Duration.ofMinutes(1));
    }
    @ExceptionHandler({MethodArgumentTypeMismatchException.class, MissingServletRequestParameterException.class})
    public ResponseEntity<ApiExceptionHandler.ApiErrorResponse> parameters() {
        return new ApiExceptionHandler().handleApiException(new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "表情包分页或版本参数无效。"));
    }
    private static <T> ResponseEntity<ApiEnvelope<T>> response(T value) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("Pragma", "no-cache").body(new ApiEnvelope<>(value));
    }
}
