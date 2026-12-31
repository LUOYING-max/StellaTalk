package com.stellatalk.backend.catalog;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.profile.CoverValidator;
import java.io.IOException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Published snapshots stay unchanged while an administrator edits a draft. */
@Service
public class ContentCatalogService {
    public record Input(JsonNode payload, Long revision) { }
    public record Item(String id, String kind, String name, String status, long revision,
                       boolean builtin, boolean available, JsonNode payload, Instant updatedAt) { }
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final LinkedHashMap<String, JsonNode> builtins = new LinkedHashMap<>();
    private static final Set<String> PERSONALITY_FIELDS = Set.of("id", "name", "audience", "category", "genre", "avatar", "tagline", "description", "systemPrompt", "temperature");
    private static final Set<String> THEME_FIELDS = Set.of("schemaVersion", "id", "name", "author", "mode", "colors", "effect", "radius", "background");
    private static final Set<String> COLOR_FIELDS = Set.of("background", "text", "accent", "panel", "muted", "onAccent", "border", "userBubble", "assistantBubble", "sidebar");

    public ContentCatalogService(JdbcTemplate jdbc, ObjectMapper mapper, Clock clock) {
        this.jdbc = jdbc; this.mapper = mapper; this.clock = clock;
        try (var input = new ClassPathResource("catalog/builtin-personalities.json").getInputStream()) {
            for (JsonNode item : mapper.readTree(input)) builtins.put(item.path("id").asText(), item);
        } catch (IOException e) { throw new IllegalStateException("Built-in personality catalog is missing", e); }
    }

    @Transactional(readOnly = true)
    public List<Item> list(String kind) {
        kind(kind);
        LinkedHashMap<String, Item> items = new LinkedHashMap<>();
        if (kind.equals("personalities")) builtins.forEach((id, payload) -> items.put(id, builtin(id, payload)));
        for (Item item : stored(kind)) items.put(item.id(), item);
        return items.values().stream().filter(item -> !item.status().equals("deleted")).toList();
    }

    @Transactional
    public Item create(String actor, String kind, Input input) {
        kind(kind); JsonNode payload = validate(kind, input == null ? null : input.payload()); lock(kind);
        String id = payload.path("id").asText();
        if (isBuiltin(kind, id) || !jdbc.queryForList("SELECT id FROM administrator_content_catalog WHERE kind=? AND id=?", kind, id).isEmpty())
            throw new ApiException(HttpStatus.CONFLICT, "CATALOG_CONFLICT", "此标识已存在，请刷新后重试。");
        if (list(kind).size() >= 100) throw new ApiException(HttpStatus.CONFLICT, "CATALOG_CAPACITY", "每类最多保留 100 项，请先删除不用的草稿。");
        jdbc.update("INSERT INTO administrator_content_catalog (kind,id,status,revision,payload_json,published_json,updated_at,updated_by) VALUES (?,?,'draft',1,?,NULL,?,?)",
                kind, id, payload.toString(), now(), actor);
        return require(kind, id);
    }

    @Transactional
    public Item update(String actor, String kind, String id, Input input) {
        kind(kind); JsonNode payload = validate(kind, input == null ? null : input.payload());
        if (!payload.path("id").asText().equals(id)) throw invalid();
        lock(kind); Item item = require(kind, id); revision(item, input.revision());
        materialize(item, actor);
        jdbc.update("UPDATE administrator_content_catalog SET payload_json=?,status='draft',revision=revision+1,updated_at=?,updated_by=? WHERE kind=? AND id=?",
                payload.toString(), now(), actor, kind, id);
        return require(kind, id);
    }

    @Transactional
    public Item transition(String actor, String kind, String id, String action, Long expected) {
        kind(kind); lock(kind); Item item = require(kind, id); revision(item, expected);
        if (!Set.of("publish", "withdraw", "delete").contains(action)) throw invalid();
        if (action.equals("delete") && (item.available() || item.builtin()))
            throw new ApiException(HttpStatus.CONFLICT, "CATALOG_PUBLISHED", item.builtin() ? "内置性格可以下架，不能删除。" : "请先下架，再删除。");
        materialize(item, actor);
        String status = switch (action) { case "publish" -> "published"; case "withdraw" -> "withdrawn"; default -> "deleted"; };
        jdbc.update("UPDATE administrator_content_catalog SET status=?,published_json=?,revision=revision+1,updated_at=?,updated_by=? WHERE kind=? AND id=?",
                status, action.equals("publish") ? item.payload().toString() : null, now(), actor, kind, id);
        return action.equals("delete") ? null : require(kind, id);
    }

    @Transactional(readOnly = true)
    public ObjectNode manifest(String kind) {
        kind(kind); LinkedHashMap<String, JsonNode> items = new LinkedHashMap<>();
        if (kind.equals("personalities")) builtins.forEach((id, payload) -> items.put(id, payload));
        jdbc.query("SELECT id,published_json FROM administrator_content_catalog WHERE kind=?", row -> {
            String id = row.getString("id"), published = row.getString("published_json");
            if (published == null) items.remove(id); else items.put(id, parse(published));
        }, kind);
        ObjectNode root = mapper.createObjectNode().put("version", 1);
        var array = root.putArray("items"); items.values().forEach(array::add);
        return root;
    }

    private List<Item> stored(String kind) {
        return jdbc.query("SELECT * FROM administrator_content_catalog WHERE kind=? ORDER BY updated_at DESC,id", (row, n) -> {
            JsonNode payload = parse(row.getString("payload_json")); String id = row.getString("id");
            return new Item(id, kind, payload.path("name").asText(), row.getString("status"), row.getLong("revision"),
                    isBuiltin(kind, id), row.getString("published_json") != null, payload, row.getTimestamp("updated_at").toInstant());
        }, kind);
    }
    private Item require(String kind, String id) {
        validId(id);
        return list(kind).stream().filter(item -> item.id().equals(id)).findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "内容不存在，请刷新列表。"));
    }
    private Item builtin(String id, JsonNode payload) { return new Item(id, "personalities", payload.path("name").asText(), "published", 0, true, true, payload.deepCopy(), null); }
    private boolean isBuiltin(String kind, String id) { return kind.equals("personalities") && builtins.containsKey(id); }
    private void materialize(Item item, String actor) {
        if (item.revision() != 0) return;
        jdbc.update("INSERT INTO administrator_content_catalog (kind,id,status,revision,payload_json,published_json,updated_at,updated_by) VALUES (?,?,'published',0,?,?,?,?)",
                item.kind(), item.id(), item.payload().toString(), item.payload().toString(), now(), actor);
    }
    private void lock(String kind) { jdbc.queryForObject("SELECT kind FROM administrator_content_locks WHERE kind=? FOR UPDATE", String.class, kind); }
    private Timestamp now() { return Timestamp.from(Instant.now(clock)); }
    private JsonNode parse(String json) { try { return mapper.readTree(json); } catch (IOException e) { throw new IllegalStateException("Invalid stored catalog data", e); } }
    private static void revision(Item item, Long expected) {
        if (expected == null || expected != item.revision() || item.revision() == Long.MAX_VALUE)
            throw new ApiException(HttpStatus.CONFLICT, "CATALOG_CONFLICT", "内容已被其他管理员修改，请关闭弹窗并刷新后重试。");
    }
    private static void kind(String kind) { if (!Set.of("personalities", "themes").contains(kind)) throw invalid(); }
    private static void validId(String id) { if (id == null || !id.matches("[a-z0-9][a-z0-9-]{0,55}") || Set.of("blank", "custom", "light", "dark", "starry", "sakura", "system").contains(id)) throw invalid(); }
    private static String text(JsonNode payload, String key, int max, boolean required) {
        JsonNode value = payload.get(key);
        if (value == null && !required) return "";
        if (value == null || !value.isTextual() || value.textValue().length() > max || required && value.textValue().isBlank()) throw invalid();
        return value.textValue();
    }
    private JsonNode validate(String kind, JsonNode payload) {
        if (payload == null || !payload.isObject() || payload.toString().length() > 300_000) throw invalid();
        validId(text(payload, "id", 56, true));
        Set<String> fields = kind.equals("themes") ? THEME_FIELDS : PERSONALITY_FIELDS;
        payload.fieldNames().forEachRemaining(key -> { if (!fields.contains(key)) throw invalid(); });
        text(payload, "name", kind.equals("themes") ? 40 : 60, true);
        if (kind.equals("personalities")) {
            if (!Set.of("male", "female").contains(text(payload, "audience", 10, true)) ||
                    !Set.of("modern", "historical", "fantasy", "campus").contains(text(payload, "category", 20, true))) throw invalid();
            text(payload, "genre", 40, true); text(payload, "avatar", 24, true); text(payload, "tagline", 160, true);
            text(payload, "description", 500, true); text(payload, "systemPrompt", 100_000, true);
            JsonNode temperature = payload.path("temperature");
            if (!temperature.isNumber() || !Double.isFinite(temperature.doubleValue()) || temperature.doubleValue() < 0 || temperature.doubleValue() > 2) throw invalid();
        } else {
            if (!payload.path("schemaVersion").isIntegralNumber() || payload.path("schemaVersion").intValue() != 1 ||
                    !Set.of("light", "dark").contains(text(payload, "mode", 10, true)) ||
                    !Set.of("none", "stars", "petals", "moonlight").contains(text(payload, "effect", 20, true))) throw invalid();
            text(payload, "author", 60, false);
            JsonNode colors = payload.path("colors"); if (!colors.isObject()) throw invalid();
            for (String key : List.of("background", "text", "accent")) if (!colors.has(key)) throw invalid();
            colors.fields().forEachRemaining(entry -> {
                if (!COLOR_FIELDS.contains(entry.getKey()) || !entry.getValue().isTextual() || !entry.getValue().textValue().matches("#[a-fA-F0-9]{6}")) throw invalid();
            });
            if (payload.has("radius") && (!payload.path("radius").isNumber() || !Double.isFinite(payload.path("radius").doubleValue()) || payload.path("radius").doubleValue() < 0 || payload.path("radius").doubleValue() > 28)) throw invalid();
            if (payload.has("background")) {
                String background = text(payload, "background", 191_200, true);
                if (!CoverValidator.isValid(background) || Base64.getDecoder().decode(background.substring(background.indexOf(',') + 1)).length > 140 * 1024) throw invalid();
            }
        }
        return payload.deepCopy();
    }
    private static ApiException invalid() { return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "内容格式无效，请检查名称、正文、分类和主题颜色；主题背景不超过 140 KiB。"); }
}
