package com.stellatalk.backend.profile;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

class CoverValidatorTest {
    private static final byte[] PNG = {(byte) 137, 80, 78, 71, 13, 10, 26, 10};
    private static final byte[] JPEG = {(byte) 255, (byte) 216, (byte) 255};
    private static final byte[] WEBP = "RIFF0000WEBP".getBytes(StandardCharsets.US_ASCII);

    @Test void acceptsAnimatedAndVideoCoversWithoutChangingAvatarRules() throws Exception {
        byte[] mp4 = java.nio.file.Files.readAllBytes(java.nio.file.Path.of("../tests/fixtures/api-tutorial.mp4"));
        byte[] webm = java.nio.file.Files.readAllBytes(java.nio.file.Path.of("../tests/fixtures/background-loop.webm"));
        byte[] gif = java.nio.file.Files.readAllBytes(java.nio.file.Path.of("../tests/fixtures/background-loop.gif"));
        assertTrue(CoverValidator.isValid(dataUrl("video/mp4", mp4)));
        assertTrue(CoverValidator.isValid(dataUrl("video/webm", webm)));
        assertTrue(CoverValidator.isValid(dataUrl("image/gif", gif)));
        assertFalse(AvatarValidator.isValid(dataUrl("video/mp4", mp4)));
        assertFalse(CoverValidator.isValid(dataUrl("video/mp4", gif)));
        assertFalse(CoverValidator.isValid(dataUrl("video/webm", mp4)));
        assertFalse(CoverValidator.isValid(dataUrl("video/quicktime", mp4)));
        assertFalse(CoverValidator.isValid("https://tracking.invalid/background.mp4"));
    }

    @Test
    void acceptsNullAndEmptyAsPatchPreserveAndClearValues() {
        assertTrue(CoverValidator.isValid(null));
        assertTrue(CoverValidator.isValid(""));
    }

    @ParameterizedTest
    @MethodSource("supportedImages")
    void acceptsSupportedImageDataUrls(String mime, byte[] bytes) {
        assertTrue(CoverValidator.isValid(dataUrl(mime, bytes)));
    }

    static Stream<Arguments> supportedImages() {
        return Stream.of(Arguments.of("image/png", PNG), Arguments.of("image/jpeg", JPEG),
                Arguments.of("image/webp", WEBP));
    }

    @ParameterizedTest
    @MethodSource("invalidValues")
    void rejectsNonImagesMalformedBase64AndIncorrectSignatures(String value) {
        assertFalse(CoverValidator.isValid(value));
    }

    static Stream<String> invalidValues() {
        return Stream.of(" ", "星空", "🌟", "https://example.com/cover.png", "//example.com/cover.png",
                "C:\\pictures\\cover.png", "/pictures/cover.png", "data:image/svg+xml;base64,PHN2Zz4=",
                "data:image/gif;base64,R0lGODlh", "data:image/png;base64,", "data:image/png;base64,%%%%",
                "data:image/png;base64,iVBORw0KGgo", "data:image/png;base64,iVBORw0KGgp=",
                "data:image/png;base64,iVBORw0KGgo===", "data:image/png;base64,iVBORw0KGgo=\n",
                " data:image/png;base64,iVBORw0KGgo=", "data:image/png;BASE64,iVBORw0KGgo=",
                "data:image/png;base64,SGVsbG8=", dataUrl("image/png", JPEG), dataUrl("image/jpeg", PNG),
                dataUrl("image/webp", "RIFF0000WEB".getBytes(StandardCharsets.US_ASCII)),
                dataUrl("image/png", Arrays.copyOf(PNG, PNG.length - 1)),
                dataUrl("image/jpeg", Arrays.copyOf(JPEG, JPEG.length - 1)));
    }

    @Test
    void limitsCompleteDataUrlRatherThanDecodedBytesAndPreservesAvatarLimit() {
        String prefix = "data:image/jpeg;base64,";
        int decodedLength = ((CoverValidator.MAX_DATA_URL_LENGTH - prefix.length()) / 4) * 3;
        byte[] bytes = Arrays.copyOf(JPEG, decodedLength);
        String maximumImage = dataUrl("image/jpeg", bytes);
        assertTrue(maximumImage.length() <= CoverValidator.MAX_DATA_URL_LENGTH);
        assertTrue(CoverValidator.isValid(maximumImage));
        assertFalse(AvatarValidator.isValid(maximumImage));
        String oversizedImage = dataUrl("image/jpeg", Arrays.copyOf(bytes, decodedLength + 3));
        assertTrue(oversizedImage.length() > CoverValidator.MAX_DATA_URL_LENGTH);
        assertFalse(CoverValidator.isValid(oversizedImage));
        assertFalse(CoverValidator.isValid("x".repeat(CoverValidator.MAX_DATA_URL_LENGTH + 1)));
    }

    private static String dataUrl(String mime, byte[] bytes) {
        return "data:" + mime + ";base64," + Base64.getEncoder().encodeToString(bytes);
    }
}
