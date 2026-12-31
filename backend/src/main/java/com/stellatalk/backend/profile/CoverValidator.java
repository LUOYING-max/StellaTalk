package com.stellatalk.backend.profile;

import java.util.Base64;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

public final class CoverValidator {
    public static final int MAX_DATA_URL_LENGTH = 2 * 1024 * 1024;
    private static final Pattern DATA_URL = Pattern.compile("^data:(image/(?:jpeg|png|webp|gif)|video/(?:mp4|webm));base64,([A-Za-z0-9+/]+={0,2})$");

    private CoverValidator() { }

    public static boolean isValid(String value) {
        if (value == null || value.isEmpty()) return true;
        if (value.length() > MAX_DATA_URL_LENGTH) return false;
        var match = DATA_URL.matcher(value);
        if (!match.matches() || match.group(2).length() % 4 != 0) return false;
        try {
            byte[] bytes = Base64.getDecoder().decode(match.group(2));
            if (!Base64.getEncoder().encodeToString(bytes).equals(match.group(2))) return false;
            String mime = match.group(1);
            if (mime.equals("image/jpeg") || mime.equals("image/png") || mime.equals("image/webp"))
                return AvatarValidator.isImageDataUrl(value, MAX_DATA_URL_LENGTH) && BackgroundDuration.isAllowed(bytes, mime);
            if (bytes.length < 16) return false;
            String header = new String(bytes, 0, Math.min(bytes.length, 1024), StandardCharsets.ISO_8859_1);
            boolean validHeader = switch (mime) {
                case "image/gif" -> header.startsWith("GIF87a") || header.startsWith("GIF89a");
                case "video/mp4" -> header.substring(4, 8).equals("ftyp") && header.substring(8, 12).matches("isom|iso[2-9]|mp41|mp42|avc1|M4V |MSNV|dash");
                default -> bytes[0] == 0x1a && bytes[1] == 0x45 && bytes[2] == (byte)0xdf && bytes[3] == (byte)0xa3 && header.contains("webm");
            };
            return validHeader && BackgroundDuration.isAllowed(bytes, mime);
        } catch (IllegalArgumentException failure) { return false; }
    }
}
