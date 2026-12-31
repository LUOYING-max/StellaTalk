package com.stellatalk.backend.agent;

import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class WebpageController {
    private final WebpageService service;
    public WebpageController(WebpageService service) { this.service = service; }

    @PostMapping("/api/v1/me/agent/webpage")
    public ApiEnvelope<WebpageService.Result> read(Authentication authentication,
            @Valid @RequestBody ReadRequest request, HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Pragma", "no-cache");
        return new ApiEnvelope<>(service.read(((UserPrincipal) authentication.getPrincipal()).userId(), request.url()));
    }

    public record ReadRequest(@NotBlank @Size(max = 2048) String url) { }
}
