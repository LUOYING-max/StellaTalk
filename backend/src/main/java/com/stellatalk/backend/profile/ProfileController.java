package com.stellatalk.backend.profile;

import com.stellatalk.backend.auth.UserPrincipal;
import com.stellatalk.backend.common.ApiEnvelope;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/me")
public class ProfileController {
    private final ProfileService profileService;

    public ProfileController(ProfileService profileService) {
        this.profileService = profileService;
    }

    @GetMapping
    public ApiEnvelope<UserView> get(Authentication authentication) {
        return new ApiEnvelope<>(profileService.get(principal(authentication).userId()));
    }

    @PatchMapping
    public ApiEnvelope<UserView> update(Authentication authentication,
            @RequestBody ProfileService.UpdateProfileRequest request) {
        return new ApiEnvelope<>(profileService.update(principal(authentication).userId(), request));
    }

    private UserPrincipal principal(Authentication authentication) {
        return (UserPrincipal) authentication.getPrincipal();
    }
}
