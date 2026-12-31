package com.stellatalk.backend.profile;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.user.UserEntity;
import com.stellatalk.backend.user.UserProfileEntity;
import com.stellatalk.backend.user.UserProfileRepository;
import com.stellatalk.backend.user.UserRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;

@ExtendWith(MockitoExtension.class)
class ProfileServiceTest {
    private static final Instant CREATED = Instant.parse("2026-10-01T00:00:00Z");
    private static final Instant NOW = Instant.parse("2026-10-31T12:00:00Z");
    private static final String COVER = "data:image/png;base64,iVBORw0KGgo=";
    private static final String OTHER_COVER = "data:image/jpeg;base64,/9j/";

    @Mock UserRepository users;
    @Mock UserProfileRepository profiles;
    private ProfileService service;
    private UserProfileEntity profile;

    @BeforeEach
    void setUp() {
        service = new ProfileService(users, profiles, Clock.fixed(NOW, ZoneOffset.UTC));
        profile = new UserProfileEntity("owner-a", "星语庭", CREATED);
        profile.update("星语庭", "🌟", COVER, "原有签名", "zh-CN", "Asia/Shanghai", CREATED);
    }

    private void existingProfile() {
        when(users.findById("owner-a")).thenReturn(Optional.of(new UserEntity("owner-a", "stella", "stella",
                "person@example.com", "person@example.com", "unused-test-hash", CREATED)));
        when(profiles.findById("owner-a")).thenReturn(Optional.of(profile));
    }

    private UserView update(ProfileService.UpdateProfileRequest request) {
        existingProfile();
        when(profiles.save(profile)).thenReturn(profile);
        return service.update("owner-a", request);
    }

    @Test
    void getReturnsAvatarCoverSignatureAndProfileTimestamps() {
        existingProfile();
        UserView view = service.get("owner-a");
        assertEquals("owner-a", view.id());
        assertEquals("🌟", view.avatar());
        assertEquals(COVER, view.cover());
        assertEquals("原有签名", view.bio());
        assertEquals(CREATED, view.createdAt());
        assertEquals(CREATED, view.updatedAt());
        verify(profiles).findById("owner-a");
        verify(profiles, never()).save(any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"cover\":null}"})
    void omittedAndExplicitNullCoverPreserveTheStoredImage(String json) throws Exception {
        ProfileService.UpdateProfileRequest request = new ObjectMapper().readValue(json,
                ProfileService.UpdateProfileRequest.class);
        UserView view = update(request);
        assertEquals(COVER, view.cover());
        assertEquals("🌟", view.avatar());
        assertEquals("原有签名", view.bio());
        assertEquals(NOW, view.updatedAt());
    }

    @Test
    void coverCanBeReplacedWithoutChangingAvatarOrSignature() {
        UserView view = update(new ProfileService.UpdateProfileRequest(null, null, OTHER_COVER, null, null, null));
        assertEquals(OTHER_COVER, view.cover());
        assertEquals("🌟", view.avatar());
        assertEquals("原有签名", view.bio());
    }

    @Test
    void emptyCoverClearsOnlyTheCover() {
        UserView view = update(new ProfileService.UpdateProfileRequest(null, null, "", null, null, null));
        assertNull(view.cover());
        assertEquals("🌟", view.avatar());
        assertEquals("原有签名", view.bio());
    }

    @Test
    void signatureAndAvatarUpdatesPreserveCoverAndNormalizeBlankAvatar() {
        UserView view = update(new ProfileService.UpdateProfileRequest(" 新昵称 ", "", null, "新签名", null, null));
        assertEquals("新昵称", view.displayName());
        assertNull(view.avatar());
        assertEquals("新签名", view.bio());
        assertEquals(COVER, view.cover());
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://example.com/a.png", "C:\\cover.png", "data:image/svg+xml;base64,PHN2Zz4=", "🌟", " "})
    void invalidCoversCannotModifyTheProfile(String cover) {
        existingProfile();
        ApiException exception = assertThrows(ApiException.class, () -> service.update("owner-a",
                new ProfileService.UpdateProfileRequest("changed", null, cover, "changed", null, null)));
        assertEquals(HttpStatus.BAD_REQUEST, exception.getStatus());
        assertEquals("VALIDATION", exception.getCode());
        assertEquals("星语庭", profile.getDisplayName());
        assertEquals(COVER, profile.getCover());
        assertEquals("原有签名", profile.getBio());
        verify(profiles, never()).save(any());
    }

    @Test
    void oversizedSignatureCannotModifyTheProfile() {
        existingProfile();
        assertThrows(ApiException.class, () -> service.update("owner-a",
                new ProfileService.UpdateProfileRequest(null, null, null, "a".repeat(501), null, null)));
        assertEquals("原有签名", profile.getBio());
        verify(profiles, never()).save(any());
    }

    @Test
    void unknownUserCannotReadOrWriteAnotherProfile() {
        when(users.findById("owner-missing")).thenReturn(Optional.empty());
        ApiException exception = assertThrows(ApiException.class, () -> service.get("owner-missing"));
        assertEquals(HttpStatus.NOT_FOUND, exception.getStatus());
        verify(profiles, never()).findById(any());
        verify(profiles, never()).save(any());
    }
}
