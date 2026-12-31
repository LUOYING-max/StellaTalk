package com.stellatalk.backend.companion;

import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/me/companions")
public class CompanionProfileController {
    private final CompanionProfileService service;

    public CompanionProfileController(CompanionProfileService service) {
        this.service = service;
    }

    @GetMapping
    public ApiEnvelope<List<CompanionProfileService.CompanionView>> list(Authentication authentication) {
        return new ApiEnvelope<>(service.list(principal(authentication).userId()));
    }

    @PutMapping("/{id}")
    public ApiEnvelope<CompanionProfileService.CompanionView> upsert(Authentication authentication,
            @PathVariable String id, @RequestBody CompanionProfileService.UpsertCompanionRequest request) {
        return new ApiEnvelope<>(service.upsert(principal(authentication).userId(), id, request));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(Authentication authentication, @PathVariable String id) {
        service.delete(principal(authentication).userId(), id);
    }

    private UserPrincipal principal(Authentication authentication) {
        return (UserPrincipal) authentication.getPrincipal();
    }
}
