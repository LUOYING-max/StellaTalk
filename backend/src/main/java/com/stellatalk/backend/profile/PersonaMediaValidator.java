package com.stellatalk.backend.profile;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;

/** Private inline media travels inside the encrypted partner vault record. */
public final class PersonaMediaValidator {
    public static final int MAX_ITEMS = 100;
    public static final int MAX_ITEM_LENGTH = 192 * 1024;
    public static final int MAX_LIBRARY_LENGTH = MAX_ITEMS * MAX_ITEM_LENGTH;
    private static final Set<String> FIELDS = Set.of("id", "kind", "name", "url", "createdAt");
    private static final Pattern GIF = Pattern.compile("^data:image/gif;base64,([A-Za-z0-9+/]+={0,2})$");
    private PersonaMediaValidator() { }

    public static boolean isValid(JsonNode library) {
        return valid(library, MAX_ITEMS);
    }

    public static boolean isStoredValid(JsonNode library) {
        return valid(library, 200);
    }

    private static boolean valid(JsonNode library, int maxItems) {
        if (library == null || !library.isArray() || library.size() > maxItems) return false;
        Set<String> ids = new HashSet<>();
        long total = 0;
        for (JsonNode item : library) {
            if (!item.isObject()) return false;
            var fields = item.fieldNames();
            while (fields.hasNext()) if (!FIELDS.contains(fields.next())) return false;
            String id = item.path("id").asText("");
            String name = item.path("name").asText("");
            String url = item.path("url").asText("");
            if (!item.path("id").isTextual() || id.isBlank() || id.length() > 200 || !ids.add(id)
                    || !item.path("name").isTextual() || name.isBlank() || name.length() > 100 || name.indexOf(0) >= 0
                    || !Set.of("image", "sticker").contains(item.path("kind").asText())
                    || !item.path("createdAt").isIntegralNumber() || !item.path("createdAt").canConvertToLong()
                    || item.path("createdAt").asLong() < 0 || item.path("createdAt").asLong() > 8_640_000_000_000_000L
                    || !item.path("url").isTextual() || url.length() > MAX_ITEM_LENGTH) return false;
            total += url.length();
            if (total > (long) maxItems * MAX_ITEM_LENGTH || !validImage(url)) return false;
        }
        return true;
    }

    private static boolean validImage(String value) {
        if (AvatarValidator.isImageDataUrl(value, MAX_ITEM_LENGTH)) return true;
        var match = GIF.matcher(value);
        if (!match.matches() || match.group(1).length() % 4 != 0) return false;
        try {
            byte[] bytes = Base64.getDecoder().decode(match.group(1));
            if (bytes.length < 10 || !Base64.getEncoder().encodeToString(bytes).equals(match.group(1))) return false;
            String header = new String(bytes, 0, 6, StandardCharsets.US_ASCII);
            int width = (bytes[6] & 255) | ((bytes[7] & 255) << 8);
            int height = (bytes[8] & 255) | ((bytes[9] & 255) << 8);
            return (header.equals("GIF87a") || header.equals("GIF89a"))
                    && width > 0 && height > 0 && width <= 16384 && height <= 16384 && (long) width * height <= 40_000_000;
        } catch (IllegalArgumentException ignored) { return false; }
    }
}
