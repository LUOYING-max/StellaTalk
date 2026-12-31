package com.stellatalk.backend.vault;

import com.fasterxml.jackson.databind.JsonNode;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.profile.AvatarValidator;
import com.stellatalk.backend.profile.CoverValidator;
import com.stellatalk.backend.profile.PersonaMediaValidator;
import java.net.URI;
import java.util.Set;
import org.springframework.http.HttpStatus;

final class VaultDataValidator {
    private static final Set<String> PERSONA_FIELDS = Set.of("id", "name", "avatar", "cover", "description", "systemPrompt",
            "memory", "connectionId", "model", "temperature", "maxOutputTokens", "memoryEnabled", "narrationEnabled", "voice", "agent",
            "createdAt", "updatedAt", "mediaLibrary");
    private static final Set<String> CONNECTION_FIELDS = Set.of("id", "providerType", "displayName", "baseUrl",
            "defaultModel", "enabled", "requestTimeoutMs", "maxRetries", "allowLocalHttp", "supportsImages",
            "createdAt", "updatedAt", "apiKey");
    private VaultDataValidator() { }

    static void validateIdentity(String kind, String id) {
        if (!Set.of("persona", "connection").contains(kind) || !validId(id)) throw invalid();
    }

    private static boolean validId(String id) {
        return id != null && !id.isEmpty() && id.codePointCount(0, id.length()) <= 200
                && !id.equals(".") && !id.equals("..")
                && id.codePoints().noneMatch(c -> Character.isWhitespace(c) || Character.isSpaceChar(c)
                        || Character.isISOControl(c) || Character.getType(c) == Character.FORMAT
                        || Character.getType(c) == Character.SURROGATE || "/\\%?#".indexOf(c) >= 0);
    }

    static void validate(String kind, String id, JsonNode data) {
        validateIdentity(kind, id);
        shape(data, kind.equals("persona") ? PERSONA_FIELDS : CONNECTION_FIELDS);
        String dataId = data.path("id").textValue();
        if (!validId(dataId) || !id.equals(dataId)) throw invalid();
        number(data, "createdAt", 0, 8.64e15, true);
        number(data, "updatedAt", 0, 8.64e15, true);
        if (kind.equals("persona")) persona(data); else connection(data);
    }

    private static void persona(JsonNode data) {
        text(data, "name", 1, 100);
        if (data.path("name").textValue().isBlank()) throw invalid();
        text(data, "avatar", 0, AvatarValidator.MAX_DATA_URL_LENGTH);
        if (!AvatarValidator.isValid(data.path("avatar").textValue())) throw invalid();
        if (data.has("cover")) {
            text(data, "cover", 0, 512 * 1024);
            if (!CoverValidator.isValid(data.path("cover").textValue())) throw invalid();
        }
        text(data, "description", 0, 2000);
        if (data.has("mediaLibrary") && !PersonaMediaValidator.isValid(data.get("mediaLibrary"))) throw invalid();
        text(data, "systemPrompt", 0, 100_000);
        if (data.has("memory")) text(data, "memory", 0, 100_000);
        text(data, "connectionId", 0, 200);
        text(data, "model", 0, 200);
        number(data, "temperature", 0, 2, false);
        number(data, "maxOutputTokens", 1, 1_000_000, true);
        bool(data, "memoryEnabled", false);
        bool(data, "narrationEnabled", true);
        if (data.has("agent")) {
            JsonNode agent = data.get("agent");
            shape(agent, Set.of("enabled", "tools", "maxToolCalls", "explicitlyDisabled", "mediaExplicitlyDisabled"));
            bool(agent, "enabled", false);
            bool(agent, "explicitlyDisabled", true);
            bool(agent, "mediaExplicitlyDisabled", true);
            number(agent, "maxToolCalls", 1, 6, true);
            JsonNode tools = agent.path("tools");
            if (!tools.isArray() || tools.size() > 51) throw invalid();
            Set<String> seen = new java.util.HashSet<>();
            for (JsonNode tool : tools) {
                if (!tool.isTextual() || !seen.add(tool.textValue())
                        || !tool.textValue().matches("read_memory|search_chat_history|create_reminder|read_webpage|manage_moments|send_media|mcp:[A-Za-z0-9_-]{1,100}"))
                    throw invalid();
            }
            // The default media capability must fit even when an older partner
            // has already selected the original maximum of 50 tools.
            if (seen.size() > 50 && !seen.contains("send_media")) throw invalid();
        }
        if (data.has("voice")) {
            JsonNode voice = data.get("voice");
            shape(voice, Set.of("enabled", "connectionId", "model", "voice", "speed"));
            bool(voice, "enabled", false);
            text(voice, "connectionId", 0, 200);
            text(voice, "model", 0, 200);
            text(voice, "voice", 0, 200);
            number(voice, "speed", 0.25, 4, false);
        }
    }

    private static void connection(JsonNode data) {
        text(data, "providerType", 1, 20);
        if (!Set.of("openai", "anthropic", "gemini").contains(data.path("providerType").textValue())) throw invalid();
        text(data, "displayName", 1, 100);
        text(data, "baseUrl", 1, 2048);
        text(data, "defaultModel", 0, 200);
        bool(data, "enabled", false);
        bool(data, "allowLocalHttp", true);
        bool(data, "supportsImages", true);
        number(data, "requestTimeoutMs", 1000, 3_600_000, true);
        number(data, "maxRetries", 0, 5, true);
        if (data.has("apiKey")) {
            text(data, "apiKey", 0, 16_384);
            if (data.path("apiKey").textValue().indexOf('\r') >= 0
                    || data.path("apiKey").textValue().indexOf('\n') >= 0) throw invalid();
        }
        try {
            URI uri = new URI(data.path("baseUrl").textValue());
            String host = uri.getHost();
            boolean local = host != null && Set.of("localhost", "127.0.0.1", "[::1]").contains(host);
            boolean httpAllowed = "http".equals(uri.getScheme()) && local && data.path("allowLocalHttp").asBoolean(false);
            if (host == null || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null
                    || !("https".equals(uri.getScheme()) || httpAllowed)) throw invalid();
        } catch (java.net.URISyntaxException exception) {
            throw invalid();
        }
    }

    private static void shape(JsonNode data, Set<String> allowed) {
        if (data == null || !data.isObject()) throw invalid();
        data.fieldNames().forEachRemaining(field -> { if (!allowed.contains(field)) throw invalid(); });
    }
    private static void text(JsonNode data, String field, int min, int max) {
        JsonNode value = data.path(field);
        if (!value.isTextual() || value.textValue().length() < min || value.textValue().length() > max
                || value.textValue().indexOf('\0') >= 0) throw invalid();
    }
    private static void number(JsonNode data, String field, double min, double max, boolean integer) {
        JsonNode value = data.path(field);
        double number = value.asDouble(Double.NaN);
        if (!value.isNumber() || !Double.isFinite(number) || number < min || number > max
                || (integer && number != Math.rint(number))) throw invalid();
    }
    private static void bool(JsonNode data, String field, boolean optional) {
        if (optional && !data.has(field)) return;
        if (!data.path(field).isBoolean()) throw invalid();
    }
    static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "云存储资料格式无效或超过大小限制。");
    }
}
