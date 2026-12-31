package com.stellatalk.backend.tutorial;

import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.*;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.time.Duration;
import java.util.List;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
public class ApiTutorialController {
    private final ApiTutorialService service;
    private final AuthRateLimiter limiter;
    public ApiTutorialController(ApiTutorialService service, AuthRateLimiter limiter) { this.service=service; this.limiter=limiter; }
    @GetMapping("/api/v1/tutorials/api-configuration")
    public ResponseEntity<ApiEnvelope<ApiTutorialService.Tutorial>> published() { return response(service.published()); }
    @GetMapping("/api/v1/tutorials/api-configuration/providers")
    public ResponseEntity<ApiEnvelope<List<ApiTutorialService.Tutorial>>> publishedProviders() { return response(service.publishedProviders()); }
    @GetMapping("/api/v1/admin/tutorials/api-configuration/providers/{provider}")
    public ResponseEntity<ApiEnvelope<ApiTutorialService.Tutorial>> provider(@PathVariable String provider, HttpServletRequest request) {
        limit(request, "admin-tutorial-read", 120); return response(service.admin(provider));
    }
    @PutMapping("/api/v1/admin/tutorials/api-configuration/providers/{provider}")
    public ResponseEntity<ApiEnvelope<ApiTutorialService.Tutorial>> saveProvider(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String provider, @RequestBody ApiTutorialService.Settings input, HttpServletRequest request) {
        limit(request, "admin-tutorial-save", 30); return response(service.save(user.userId(), provider, input));
    }
    @PutMapping("/api/v1/admin/tutorials/api-configuration/providers/{provider}/video")
    public ResponseEntity<ApiEnvelope<ApiTutorialService.Tutorial>> uploadProvider(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String provider, @RequestParam Long revision, HttpServletRequest request) throws IOException {
        limit(request, "admin-tutorial-upload", 6);
        return response(service.upload(user.userId(), provider, revision, request.getContentType(), request.getContentLengthLong(), request.getInputStream()));
    }
    @DeleteMapping("/api/v1/admin/tutorials/api-configuration/providers/{provider}/video")
    public ResponseEntity<ApiEnvelope<ApiTutorialService.Tutorial>> deleteProvider(@AuthenticationPrincipal UserPrincipal user,
            @PathVariable String provider, @RequestParam Long revision, HttpServletRequest request) {
        limit(request, "admin-tutorial-delete", 30); return response(service.delete(user.userId(), provider, revision));
    }
    @GetMapping("/api/v1/admin/tutorials/api-configuration")
    public ResponseEntity<ApiEnvelope<ApiTutorialService.Tutorial>> admin(HttpServletRequest request) {
        limit(request, "admin-tutorial-read", 120); return response(service.admin());
    }
    @PutMapping("/api/v1/admin/tutorials/api-configuration")
    public ResponseEntity<ApiEnvelope<ApiTutorialService.Tutorial>> save(@AuthenticationPrincipal UserPrincipal user,
            @RequestBody ApiTutorialService.Settings input, HttpServletRequest request) {
        limit(request, "admin-tutorial-save", 30); return response(service.save(user.userId(), input));
    }
    @PutMapping("/api/v1/admin/tutorials/api-configuration/video")
    public ResponseEntity<ApiEnvelope<ApiTutorialService.Tutorial>> upload(@AuthenticationPrincipal UserPrincipal user,
            @RequestParam Long revision, HttpServletRequest request) throws IOException {
        limit(request, "admin-tutorial-upload", 6);
        return response(service.upload(user.userId(), revision, request.getContentType(), request.getContentLengthLong(), request.getInputStream()));
    }
    @GetMapping("/tutorial-videos/{filename}")
    public ResponseEntity<Resource> video(@PathVariable String filename, HttpServletRequest request) {
        var video = service.video(filename);
        // Spring's resource converter implements byte ranges, seeking and HEAD without buffering the video.
        return ResponseEntity.ok().cacheControl(CacheControl.noCache()).contentType(MediaType.parseMediaType(video.mimeType()))
                .contentLength(video.size()).eTag('"' + filename + '"').header("X-Content-Type-Options", "nosniff")
                .body("HEAD".equals(request.getMethod()) ? null : new FileSystemResource(video.path()));
    }
    @ExceptionHandler({MethodArgumentTypeMismatchException.class, MissingServletRequestParameterException.class})
    public ResponseEntity<ApiExceptionHandler.ApiErrorResponse> invalidParameters() {
        return new ApiExceptionHandler().handleApiException(new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "教程版本参数无效，请刷新页面。"));
    }
    private void limit(HttpServletRequest request, String action, int count) { limiter.check(request, action, count, Duration.ofMinutes(1)); }
    private static <T> ResponseEntity<ApiEnvelope<T>> response(T value) { return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new ApiEnvelope<>(value)); }
}
