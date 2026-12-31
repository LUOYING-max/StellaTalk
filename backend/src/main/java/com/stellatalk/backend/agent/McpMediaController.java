package com.stellatalk.backend.agent;

import com.stellatalk.backend.auth.AuthRateLimiter;
import com.stellatalk.backend.common.ApiEnvelope;
import com.stellatalk.backend.auth.UserPrincipal;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class McpMediaController {
    private final McpMediaService service;
    private final AuthRateLimiter limiter;
    public McpMediaController(McpMediaService service,AuthRateLimiter limiter){this.service=service;this.limiter=limiter;}
    @PostMapping("/api/v1/me/agent/mcp/media")
    public ResponseEntity<ApiEnvelope<McpMediaService.Result>> fetch(@AuthenticationPrincipal UserPrincipal user,HttpServletRequest request,@RequestBody McpMediaService.Request body){
        limiter.check(request,"mcp-media",20,Duration.ofMinutes(1));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("Pragma","no-cache").body(new ApiEnvelope<>(service.fetch(body)));
    }
}
