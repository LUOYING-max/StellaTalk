package com.stellatalk.backend.companion;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.profile.AvatarValidator;
import com.stellatalk.backend.user.UserRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;

@ExtendWith(MockitoExtension.class)
class CompanionProfileServiceTest {
    private static final Instant NOW = Instant.parse("2026-10-31T20:00:00Z");
    private static final Instant CREATED = NOW.minusSeconds(3600);
    private static final String OWNER = "owner-a";
    private static final String OTHER_OWNER = "owner-b";
    private static final String ID = "local-companion_123";

    @Mock UserCompanionProfileRepository companions;
    @Mock UserRepository users;
    private CompanionProfileService service;

    @BeforeEach
    void setUp() {
        service = new CompanionProfileService(companions, users, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @Test
    void listOnlyQueriesAuthenticatedOwnersCompanionsAndReturnsPublicFields() {
        when(users.existsById(OWNER)).thenReturn(true);
        when(companions.findAllByOwnerIdOrderByCreatedAtAscCompanionIdAsc(OWNER)).thenReturn(List.of(
                new UserCompanionProfileEntity(OWNER, ID, "星语", "🌟", CREATED)));

        var result = service.list(OWNER);

        assertEquals(1, result.size());
        assertEquals(ID, result.getFirst().id());
        assertEquals("星语", result.getFirst().displayName());
        assertEquals("🌟", result.getFirst().avatar());
        assertEquals(CREATED, result.getFirst().createdAt());
        assertEquals(CREATED, result.getFirst().updatedAt());
        verify(companions).findAllByOwnerIdOrderByCreatedAtAscCompanionIdAsc(OWNER);
        verify(companions, never()).findAllByOwnerIdOrderByCreatedAtAscCompanionIdAsc(OTHER_OWNER);
    }

    @Test
    void listReturnsEmptyWithoutFallingBackToOtherOwners() {
        when(users.existsById(OWNER)).thenReturn(true);
        when(companions.findAllByOwnerIdOrderByCreatedAtAscCompanionIdAsc(OWNER)).thenReturn(List.of());

        assertEquals(List.of(), service.list(OWNER));

        verify(companions, never()).findAll();
    }

    @Test
    void createUsesOwnerArgumentAndFixedClock() {
        when(users.existsById(OWNER)).thenReturn(true);
        when(companions.findByOwnerIdAndCompanionId(OWNER, ID)).thenReturn(Optional.empty());
        when(companions.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        var result = service.upsert(OWNER, ID, request("  星语  ", "🌟"));

        ArgumentCaptor<UserCompanionProfileEntity> saved = ArgumentCaptor.forClass(UserCompanionProfileEntity.class);
        verify(companions).save(saved.capture());
        assertEquals(OWNER, saved.getValue().getOwnerId());
        assertEquals(ID, saved.getValue().getCompanionId());
        assertEquals("星语", result.displayName());
        assertEquals("🌟", result.avatar());
        assertEquals(NOW, result.createdAt());
        assertEquals(NOW, result.updatedAt());
    }

    @Test
    void updateRetainsCreationTimeAndChangesOnlyMatchedOwnersEntity() {
        var own = new UserCompanionProfileEntity(OWNER, ID, "旧名字", "旧头像", CREATED);
        var other = new UserCompanionProfileEntity(OTHER_OWNER, ID, "另一用户", "另一头像", CREATED);
        when(users.existsById(OWNER)).thenReturn(true);
        when(companions.findByOwnerIdAndCompanionId(OWNER, ID)).thenReturn(Optional.of(own));
        when(companions.save(own)).thenReturn(own);

        var result = service.upsert(OWNER, ID, request("新名字", "新头像"));

        assertEquals(CREATED, result.createdAt());
        assertEquals(NOW, result.updatedAt());
        assertEquals("新名字", result.displayName());
        assertEquals("新头像", result.avatar());
        assertEquals("另一用户", other.getDisplayName());
        assertEquals("另一头像", other.getAvatar());
        assertEquals(CREATED, other.getUpdatedAt());
        verify(companions, never()).findByOwnerIdAndCompanionId(OTHER_OWNER, ID);
        verify(companions, never()).save(other);
    }

    @Test
    void sameLocalIdCanBelongToDifferentOwnersWithoutOverwriting() {
        when(users.existsById(OWNER)).thenReturn(true);
        when(users.existsById(OTHER_OWNER)).thenReturn(true);
        when(companions.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        service.upsert(OWNER, ID, request("甲", "A"));
        service.upsert(OTHER_OWNER, ID, request("乙", "B"));

        ArgumentCaptor<UserCompanionProfileEntity> saved = ArgumentCaptor.forClass(UserCompanionProfileEntity.class);
        verify(companions, org.mockito.Mockito.times(2)).save(saved.capture());
        var first = saved.getAllValues().get(0);
        var second = saved.getAllValues().get(1);
        assertNotSame(first, second);
        assertEquals(OWNER, first.getOwnerId());
        assertEquals(OTHER_OWNER, second.getOwnerId());
        assertEquals(ID, first.getCompanionId());
        assertEquals(ID, second.getCompanionId());
        assertEquals("甲", first.getDisplayName());
        assertEquals("乙", second.getDisplayName());
    }

    @Test
    void deleteUsesOwnerAndIdAndDoesNotTouchOtherOwners() {
        var own = new UserCompanionProfileEntity(OWNER, ID, "甲", null, CREATED);
        when(users.existsById(OWNER)).thenReturn(true);
        when(companions.findByOwnerIdAndCompanionId(OWNER, ID)).thenReturn(Optional.of(own));

        service.delete(OWNER, ID);

        verify(companions).delete(own);
        verify(companions, never()).findByOwnerIdAndCompanionId(OTHER_OWNER, ID);
        verify(companions, never()).deleteAll();
    }

    @Test
    void deletingAnIdThatOnlyExistsForAnotherOwnerIsIdempotent() {
        when(users.existsById(OWNER)).thenReturn(true);
        when(companions.findByOwnerIdAndCompanionId(OWNER, ID)).thenReturn(Optional.empty());

        service.delete(OWNER, ID);

        verify(companions, never()).delete(any(UserCompanionProfileEntity.class));
        verify(companions, never()).findByOwnerIdAndCompanionId(OTHER_OWNER, ID);
    }

    @Test
    void missingOwnerCannotListWriteOrDeleteCompanions() {
        assertNotFound(assertThrows(ApiException.class, () -> service.list(OWNER)));
        assertNotFound(assertThrows(ApiException.class, () -> service.upsert(OWNER, ID, request("伙伴", null))));
        assertNotFound(assertThrows(ApiException.class, () -> service.delete(OWNER, ID)));
        verifyNoInteractions(companions);
    }

    @ParameterizedTest
    @MethodSource("invalidIds")
    void rejectsUnsafeIdsForBothUpsertAndDeleteBeforeRepositoryAccess(String id) {
        assertValidation(assertThrows(ApiException.class,
                () -> service.upsert(OWNER, id, request("伙伴", null))));
        assertValidation(assertThrows(ApiException.class, () -> service.delete(OWNER, id)));
        verifyNoInteractions(companions);
    }

    static Stream<String> invalidIds() {
        return Stream.of(null, "", ".", "..", " ", "a b", "a\tb", "a\nb", "a\u00a0b", "a\u200bb",
                "a\u0000b", "a\u202eb", "a\ud800b", "a/b", "a\\b", "a%b", "a?b", "a#b", "x".repeat(201));
    }

    @Test
    void allowsMaximumLocalIdAndUnicodeNameAtOneHundredCodePoints() {
        String id = "x".repeat(200);
        String name = "𠀀".repeat(100);
        when(users.existsById(OWNER)).thenReturn(true);
        when(companions.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        var result = service.upsert(OWNER, id, request(name, null));

        assertEquals(id, result.id());
        assertEquals(name, result.displayName());
        assertNull(result.avatar());
    }

    @ParameterizedTest
    @MethodSource("invalidNames")
    void rejectsInvalidNamesBeforeSaving(String displayName) {
        assertValidation(assertThrows(ApiException.class,
                () -> service.upsert(OWNER, ID, request(displayName, null))));
        verify(companions, never()).save(any());
    }

    static Stream<String> invalidNames() {
        return Stream.of(null, "", "   ", "\t\n", "x".repeat(101), "𠀀".repeat(101));
    }

    @Test
    void rejectsNullRequestWithoutRepositoryWrite() {
        assertValidation(assertThrows(ApiException.class, () -> service.upsert(OWNER, ID, null)));
        verifyNoInteractions(companions);
    }

    @ParameterizedTest
    @MethodSource("unsafeAvatars")
    void rejectsUnsafeAvatarsWithoutSaving(String avatar) {
        assertValidation(assertThrows(ApiException.class,
                () -> service.upsert(OWNER, ID, request("伙伴", avatar))));
        verify(companions, never()).save(any());
    }

    static Stream<String> unsafeAvatars() {
        return Stream.of("https://example.com/avatar.png", "C:\\avatars\\companion.png", "/avatar.png",
                "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,SGVsbG8=",
                "data:image/png;base64,iVBORw0KGgp=", "x".repeat(AvatarValidator.MAX_DATA_URL_LENGTH + 1));
    }

    @Test
    void supportsEmbeddedAvatarAndClearsAvatarWithBlankValue() {
        var own = new UserCompanionProfileEntity(OWNER, ID, "伙伴", null, CREATED);
        String png = "data:image/png;base64," + Base64.getEncoder().encodeToString(
                new byte[] {(byte) 137, 80, 78, 71, 13, 10, 26, 10});
        when(users.existsById(OWNER)).thenReturn(true);
        when(companions.findByOwnerIdAndCompanionId(OWNER, ID)).thenReturn(Optional.of(own));
        when(companions.save(own)).thenReturn(own);

        assertEquals(png, service.upsert(OWNER, ID, request("伙伴", png)).avatar());
        assertNull(service.upsert(OWNER, ID, request("伙伴", " ")).avatar());
    }

    private static CompanionProfileService.UpsertCompanionRequest request(String displayName, String avatar) {
        return new CompanionProfileService.UpsertCompanionRequest(displayName, avatar);
    }

    private static void assertValidation(ApiException exception) {
        assertEquals(HttpStatus.BAD_REQUEST, exception.getStatus());
        assertEquals("VALIDATION", exception.getCode());
    }

    private static void assertNotFound(ApiException exception) {
        assertEquals(HttpStatus.NOT_FOUND, exception.getStatus());
        assertEquals("NOT_FOUND", exception.getCode());
    }
}
