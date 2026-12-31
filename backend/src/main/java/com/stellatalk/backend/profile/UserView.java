package com.stellatalk.backend.profile;

import com.stellatalk.backend.user.UserEntity;
import com.stellatalk.backend.user.UserProfileEntity;
import java.time.Instant;

public record UserView(
        String id,
        String username,
        String email,
        boolean emailVerified,
        String displayName,
        String avatar,
        String cover,
        String bio,
        String locale,
        String timeZone,
        Instant createdAt,
        Instant updatedAt) {
    public static UserView from(UserEntity user, UserProfileEntity profile) {
        return new UserView(user.getId(), user.getUsername(), user.getEmail(), user.isEmailVerified(),
                profile.getDisplayName(), profile.getAvatar(), profile.getCover(), profile.getBio(), profile.getLocale(),
                profile.getTimeZone(), user.getCreatedAt(), profile.getUpdatedAt());
    }
}
