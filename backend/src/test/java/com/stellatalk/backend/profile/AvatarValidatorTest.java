package com.stellatalk.backend.profile;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Base64;
import org.junit.jupiter.api.Test;

class AvatarValidatorTest {
    @Test
    void acceptsTextAndSupportedImageSignatures() {
        assertTrue(AvatarValidator.isValid("🌟"));
        assertTrue(AvatarValidator.isValid("data:image/png;base64," + Base64.getEncoder().encodeToString(
                new byte[] {(byte) 137, 80, 78, 71, 13, 10, 26, 10})));
    }

    @Test
    void rejectsRemoteSvgAndOversizedAvatarValues() {
        assertFalse(AvatarValidator.isValid("https://example.com/avatar.png"));
        assertFalse(AvatarValidator.isValid("data:image/svg+xml;base64,PHN2Zz4="));
        assertFalse(AvatarValidator.isValid("x".repeat(AvatarValidator.MAX_DATA_URL_LENGTH + 1)));
    }
}
