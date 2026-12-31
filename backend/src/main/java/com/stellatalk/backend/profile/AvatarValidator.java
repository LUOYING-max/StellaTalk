package com.stellatalk.backend.profile;

import java.util.Base64;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class AvatarValidator {
    public static final int MAX_DATA_URL_LENGTH = 200 * 1024;
    private static final Pattern IMAGE_DATA_URL = Pattern.compile(
            "^data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$");

    private AvatarValidator() { }

    public static boolean isValid(String value) {
        if (value == null) return true;
        if (value.length() > MAX_DATA_URL_LENGTH) return false;
        Matcher match = IMAGE_DATA_URL.matcher(value);
        if (match.matches()) return isValidEncodedImage(match);
        String trimmed = value.trim();
        return value.length() <= 1000
                && !trimmed.matches("(?i)^[a-z][a-z0-9+.-]*:.*")
                && !value.contains("/")
                && !value.contains("\\");
    }

    static boolean isImageDataUrl(String value, int maximumLength) {
        if (value == null || value.length() > maximumLength) return false;
        Matcher match = IMAGE_DATA_URL.matcher(value);
        return match.matches() && isValidEncodedImage(match);
    }

    private static boolean isValidEncodedImage(Matcher match) {
        String encoded = match.group(2);
        if (encoded.length() % 4 != 0) return false;
        try {
            byte[] bytes = Base64.getDecoder().decode(encoded);
            if (!Base64.getEncoder().encodeToString(bytes).equals(encoded)) return false;
            return headerMatches(match.group(1), bytes);
        } catch (IllegalArgumentException exception) {
            return false;
        }
    }

    private static boolean headerMatches(String mime, byte[] bytes) {
        if (mime.equals("image/png")) {
            byte[] header = {(byte) 137, 80, 78, 71, 13, 10, 26, 10};
            if (bytes.length < header.length) return false;
            for (int index = 0; index < header.length; index++) if (bytes[index] != header[index]) return false;
            return true;
        }
        if (mime.equals("image/jpeg")) {
            return bytes.length >= 3 && (bytes[0] & 0xff) == 0xff && (bytes[1] & 0xff) == 0xd8
                    && (bytes[2] & 0xff) == 0xff;
        }
        return mime.equals("image/webp") && bytes.length >= 12
                && new String(bytes, 0, 4, java.nio.charset.StandardCharsets.US_ASCII).equals("RIFF")
                && new String(bytes, 8, 4, java.nio.charset.StandardCharsets.US_ASCII).equals("WEBP");
    }
}
