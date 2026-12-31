package com.stellatalk.backend.media;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;

/** Metadata only: client-bundled animation atlases must never become uploaded static pets. */
final class BuiltinPetCatalog {
    record Entry(String id, String name, String layout, String mimeType, int byteSize,
                 int width, int height, String sha256) { }

    private BuiltinPetCatalog() { }

    static Map<String, Entry> load(ObjectMapper mapper) {
        try (var source = BuiltinPetCatalog.class.getResourceAsStream("/media/builtin-pets.json")) {
            if (source == null) throw new IllegalStateException("Built-in pet metadata is missing.");
            var root = mapper.readTree(source);
            if (root.path("version").asInt() != 1 || !root.path("pets").isArray())
                throw new IllegalStateException("Built-in pet metadata is invalid.");
            Map<String, Entry> result = new LinkedHashMap<>();
            for (var entry : mapper.convertValue(root.path("pets"), Entry[].class)) {
                if (entry.id() == null || !entry.id().matches("[a-zA-Z0-9_-]{1,100}")
                        || entry.name() == null || entry.name().isBlank() || entry.name().length() > 60
                        || !"atlas".equals(entry.layout()) || entry.width() < 4 || entry.height() < 2
                        || entry.width() % 4 != 0 || entry.height() % 2 != 0 || entry.width() != 2 * entry.height()
                        || result.putIfAbsent(entry.id(), entry) != null)
                    throw new IllegalStateException("Built-in pet metadata is invalid.");
            }
            return java.util.Collections.unmodifiableMap(result);
        } catch (IOException failure) {
            throw new IllegalStateException("Cannot load built-in pet metadata.", failure);
        }
    }
}
