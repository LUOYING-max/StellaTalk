package com.stellatalk.backend.agent;

import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import jakarta.servlet.http.HttpServletResponse;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/me/agent/mcp")
public class McpController {
    private final McpService service;
    public McpController(McpService service) { this.service = service; }

    @ModelAttribute
    void noCache(HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Pragma", "no-cache");
    }

    @GetMapping("/servers")
    public ApiEnvelope<List<McpModels.ServerView>> servers(Authentication authentication) {
        return new ApiEnvelope<>(service.servers(owner(authentication)));
    }

    @PutMapping("/servers/{id}")
    public ApiEnvelope<McpModels.ServerView> save(Authentication authentication, @PathVariable String id,
            @RequestBody McpModels.SaveServerRequest request) {
        return new ApiEnvelope<>(service.save(owner(authentication), id, request));
    }

    @DeleteMapping("/servers/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(Authentication authentication, @PathVariable String id) {
        service.delete(owner(authentication), id);
    }

    @PostMapping("/servers/{id}/test")
    public ApiEnvelope<List<McpModels.ToolDescriptor>> test(Authentication authentication, @PathVariable String id) {
        return new ApiEnvelope<>(service.test(owner(authentication), id));
    }

    @GetMapping("/tools")
    public ApiEnvelope<List<McpModels.ToolDescriptor>> tools(Authentication authentication) {
        return new ApiEnvelope<>(service.tools(owner(authentication)));
    }

    @PostMapping("/call")
    public ApiEnvelope<McpModels.CallResult> call(Authentication authentication, @RequestBody McpModels.CallRequest request) {
        return new ApiEnvelope<>(service.call(owner(authentication), request));
    }

    private String owner(Authentication authentication) { return ((UserPrincipal) authentication.getPrincipal()).userId(); }
}
