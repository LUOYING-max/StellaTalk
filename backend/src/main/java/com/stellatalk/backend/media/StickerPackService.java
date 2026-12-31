package com.stellatalk.backend.media;

import static com.stellatalk.backend.media.StickerPackModels.*;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Separate pack lifecycle and immutable published images; existing character media is untouched. */
@Service
public class StickerPackService {
    static final int MAX_ITEMS = 200;
    static final long MAX_PACK_BYTES = 30L * 1024 * 1024;
    private static final String PREFIX = "/media-packs/sticker-packs/";
    private record Pack(String id, String name, String description, String status, long revision,
                        Instant createdAt, Instant updatedAt) { }
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final Path directory;
    public StickerPackService(JdbcTemplate jdbc, ObjectMapper mapper, Clock clock,
            @Value("${app.media-packs.directory:./media-packs}") String directory) {
        this.jdbc = jdbc; this.mapper = mapper; this.clock = clock;
        this.directory = Path.of(directory).toAbsolutePath().normalize().resolve("sticker-packs");
    }

    @Transactional(readOnly = true)
    public Page list(String q, String status, int page, int size) {
        if (page < 0 || page > 100_000 || size < 1 || size > 100 || q != null && q.length() > 60
                || status != null && !status.isEmpty() && !Set.of("draft", "published", "withdrawn").contains(status)) throw invalid();
        var where = new StringBuilder(" WHERE status<>'deleted'"); var args = new ArrayList<Object>();
        if (q != null && !q.strip().isEmpty()) { where.append(" AND LOCATE(LOWER(?),LOWER(name))>0"); args.add(q.strip()); }
        if (status != null && !status.isEmpty()) { where.append(" AND status=?"); args.add(status); }
        var rows = jdbc.query("SELECT * FROM sticker_packs" + where + " ORDER BY updated_at DESC,id", this::pack, args.toArray());
        var summaries = new ArrayList<>(rows.stream().map(value -> summary(value, items(value))).toList());
        if (status == null || status.isEmpty() || status.equals("published")) {
            String query = q == null ? "" : q.strip().toLowerCase(Locale.ROOT);
            for (var node : diskPacks()) {
                var detail = diskDetail(node);
                if (query.isEmpty() || detail.pack().name().toLowerCase(Locale.ROOT).contains(query))
                    summaries.add(detail.pack());
            }
        }
        summaries.sort(Comparator.comparing(Summary::updatedAt).reversed().thenComparing(Summary::id));
        int from = (int) Math.min(summaries.size(), (long) page * size);
        return new Page(List.copyOf(summaries.subList(from, Math.min(summaries.size(), from + size))), summaries.size(), page, size);
    }

    @Transactional(readOnly = true) public Detail get(String id) {
        return builtin(id) ? diskDetail(id) : detail(require(id, false));
    }

    @Transactional public Detail create(String actor, Input input) {
        validate(input);
        jdbc.queryForObject("SELECT id FROM sticker_pack_catalog_lock WHERE id=1 FOR UPDATE", Integer.class);
        if (count("SELECT COUNT(*) FROM sticker_packs WHERE status<>'deleted'") >= 100) throw capacity();
        String id = UUID.randomUUID().toString(); var now = Timestamp.from(Instant.now(clock));
        jdbc.update("INSERT INTO sticker_packs (id,name,description,status,revision,created_at,updated_at,created_by,updated_by) VALUES (?,?,?,'draft',1,?,?,?,?)",
                id, input.name().strip(), description(input), now, now, actor, actor);
        return get(id);
    }

    @Transactional public Detail update(String actor, String id, Input input) {
        validate(input); var current = require(id, true); revision(current, input.revision()); editable(current);
        jdbc.update("UPDATE sticker_packs SET name=?,description=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=?",
                input.name().strip(), description(input), Timestamp.from(Instant.now(clock)), actor, id);
        return get(id);
    }

    @Transactional public Detail add(String actor, String id, Upload input) {
        if (input == null) throw invalid();
        validateId(input.clientId()); String name = text(input.name(), 60, false); var tags = tags(input.tags());
        var image = StickerPackImages.parse(input.dataUrl()); var current = require(id, true); editable(current);
        var existing = jdbc.queryForList("SELECT name,tags_json,sha256 FROM sticker_pack_items WHERE pack_id=? AND client_id=?", id, input.clientId());
        if (!existing.isEmpty()) {
            var found = existing.getFirst();
            // A lost response can be retried without adding a duplicate or advancing the revision twice.
            if (!name.equals(found.get("name")) || !json(tags).equals(found.get("tags_json")) || !image.sha256().equals(found.get("sha256"))) throw conflict();
            return detail(current);
        }
        revision(current, input.revision()); var values = items(current);
        if (values.size() >= MAX_ITEMS || values.stream().mapToLong(Item::byteSize).sum() + image.bytes().length > MAX_PACK_BYTES) throw capacity();
        if (values.stream().anyMatch(item -> item.sha256().equals(image.sha256())))
            throw new ApiException(HttpStatus.CONFLICT, "STICKER_DUPLICATE", "此图片已在当前包内，无需重复上传。");
        Integer position = jdbc.queryForObject("SELECT COALESCE(MAX(sort_index),0)+1 FROM sticker_pack_items WHERE pack_id=?", Integer.class, id);
        jdbc.update("INSERT INTO sticker_pack_items (pack_id,id,client_id,name,tags_json,sort_index,mime_type,byte_size,width,height,sha256,content) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                id, UUID.randomUUID().toString(), input.clientId(), name, json(tags), position, image.mime(), image.bytes().length,
                image.width(), image.height(), image.sha256(), image.bytes());
        touch(actor, id, current.status()); return get(id);
    }

    @Transactional public Detail remove(String actor, String id, String itemId, Long expected) {
        var current = require(id, true); validateId(itemId); revision(current, expected); editable(current);
        if (jdbc.update("DELETE FROM sticker_pack_items WHERE pack_id=? AND id=?", id, itemId) != 1) throw notFound();
        touch(actor, id, current.status()); return get(id);
    }

    @Transactional public Detail publish(String actor, String id, Long expected) {
        var current = require(id, true); revision(current, expected); editable(current); var values = items(current);
        if (values.isEmpty()) throw new ApiException(HttpStatus.CONFLICT, "STICKER_EMPTY", "请至少上传一张表情，再发布整包。");
        for (var item : values)
            if (count("SELECT COUNT(*) FROM sticker_pack_images WHERE pack_id=? AND sha256=?", id, item.sha256()) == 0)
                jdbc.update("INSERT INTO sticker_pack_images (pack_id,sha256,mime_type,content) SELECT pack_id,sha256,mime_type,content FROM sticker_pack_items WHERE pack_id=? AND id=?", id, item.id());
        touch(actor, id, "published"); return get(id);
    }

    @Transactional public Detail withdraw(String actor, String id, Long expected) {
        var current = require(id, true); revision(current, expected);
        if (!current.status().equals("published")) throw new ApiException(HttpStatus.CONFLICT, "STICKER_NOT_PUBLISHED", "表情包尚未发布，请刷新列表。");
        touch(actor, id, "withdrawn"); return get(id);
    }

    @Transactional public void delete(String actor, String id, Long expected) {
        var current = require(id, true); revision(current, expected); editable(current); touch(actor, id, "deleted");
    }

    @Transactional(readOnly = true) public AdminMediaModels.Content content(String id, String itemId) {
        if (builtin(id)) {
            var entry = diskDetail(id).items().stream().filter(item -> item.id().equals(itemId)).findFirst().orElseThrow(StickerPackService::notFound);
            return publicContent(id, entry.sha256() + "." + StickerPackImages.extension(entry.mimeType()));
        }
        require(id, false); validateId(itemId);
        var rows = jdbc.query("SELECT content,mime_type,sha256 FROM sticker_pack_items WHERE pack_id=? AND id=?", this::content, id, itemId);
        if (rows.isEmpty()) throw notFound(); return rows.getFirst();
    }

    @Transactional(readOnly = true) public ObjectNode manifest() {
        ObjectNode result = mapper.createObjectNode().put("version", 1); var packs = result.putArray("packs");
        diskPacks().forEach(packs::add);
        for (var value : jdbc.query("SELECT * FROM sticker_packs WHERE status='published' ORDER BY created_at,id LIMIT 100", this::pack)) {
            var entries = items(value); var meta = summary(value, entries);
            ObjectNode node = packs.addObject().put("id", value.id()).put("name", value.name()).put("description", value.description())
                    .put("revision", value.revision()).put("updatedAt", value.updatedAt().toString()).put("coverUrl", meta.coverUrl())
                    .put("itemCount", meta.itemCount()).put("byteSize", meta.byteSize());
            node.set("items", mapper.valueToTree(entries));
        }
        return result;
    }

    @Transactional(readOnly = true) public AdminMediaModels.Content publicContent(String id, String filename) {
        if (id != null && id.startsWith("builtin-")) {
            if (!safeId(id) || !validFilename(filename)) throw notFound();
            try {
                var bytes = diskFile(id, filename); String mime = mime(filename); var image = StickerPackImages.disk(bytes, mime);
                if (!filename.equals(image.sha256() + "." + StickerPackImages.extension(mime))) throw notFound();
                return new AdminMediaModels.Content(bytes, mime, image.sha256());
            } catch (IOException | ApiException failure) { throw notFound(); }
        }
        validateId(id); if (!validFilename(filename)) throw notFound(); String hash = filename.substring(0, 64);
        var rows = jdbc.query("SELECT content,mime_type,sha256 FROM sticker_pack_images WHERE pack_id=? AND sha256=?", this::content, id, hash);
        if (rows.isEmpty() || !filename.equals(hash + "." + StickerPackImages.extension(rows.getFirst().mimeType()))) throw notFound();
        return rows.getFirst();
    }

    /** Read the operator catalog as data, discard unknown fields, and validate every referenced file. */
    private List<ObjectNode> diskPacks() {
        var output = new ArrayList<ObjectNode>();
        try {
            Path source = directory.resolve("manifest.json");
            if (!Files.isRegularFile(source) || Files.size(source) > 2 * 1024 * 1024 || !inside(source)) return output;
            JsonNode root = mapper.readTree(Files.readAllBytes(source));
            if (root == null || root.path("version").asInt() != 1 || !root.path("packs").isArray() || root.path("packs").size() > 100) return output;
            var seen = new HashSet<String>(); long totalBytes = 0;
            for (var raw : root.path("packs")) {
                try {
                    String id = raw.path("id").asText(); if (!id.startsWith("builtin-") || !safeId(id) || !seen.add(id)) continue;
                    String name = text(raw.path("name").asText(), 60, false), description = text(raw.path("description").asText(""), 300, true);
                    long revision = raw.path("revision").asLong();
                    if (!raw.path("revision").isIntegralNumber() || revision < 1 || revision > 9_007_199_254_740_991L) continue;
                    String updatedAt = Instant.parse(raw.path("updatedAt").asText()).toString();
                    var rawItems = raw.path("items"); if (!rawItems.isArray() || rawItems.isEmpty() || rawItems.size() > MAX_ITEMS) continue;
                    var entries = mapper.createArrayNode(); var ids = new HashSet<String>(); var hashes = new HashSet<String>(); long bytes = 0;
                    for (var item : rawItems) {
                        String itemId = item.path("id").asText(), hash = item.path("sha256").asText(), mime = item.path("mimeType").asText();
                        if (!safeId(itemId) || !ids.add(itemId) || !hash.matches("[a-f0-9]{64}") || !hashes.add(hash)) throw invalid();
                        String file = hash + "." + StickerPackImages.extension(mime), url = PREFIX + id + "/items/" + file;
                        if (!url.equals(item.path("url").asText())) throw invalid();
                        byte[] content = diskFile(id, file); var image = StickerPackImages.disk(content, mime); bytes += content.length;
                        if (!hash.equals(image.sha256()) || item.path("width").asInt() != image.width() || item.path("height").asInt() != image.height()
                                || item.path("byteSize").asInt() != content.length || bytes > MAX_PACK_BYTES || totalBytes + bytes > 128L * 1024 * 1024) throw invalid();
                        List<String> tags = mapper.convertValue(item.path("tags"), new TypeReference<List<String>>() { });
                        var entry = entries.addObject().put("id", itemId).put("name", text(item.path("name").asText(), 60, false))
                                .put("url", url).put("mimeType", mime).put("byteSize", content.length).put("width", image.width()).put("height", image.height()).put("sha256", hash);
                        entry.set("tags", mapper.valueToTree(tags(tags)));
                    }
                    String cover = raw.path("coverUrl").asText(); boolean matches = false;
                    for (var item : entries) if (cover.equals(item.path("url").asText())) matches = true;
                    if (!matches || raw.path("itemCount").asInt() != entries.size() || raw.path("byteSize").asLong() != bytes) continue;
                    var pack = mapper.createObjectNode().put("id", id).put("name", name).put("description", description).put("revision", revision)
                            .put("updatedAt", updatedAt).put("coverUrl", cover).put("itemCount", entries.size()).put("byteSize", bytes);
                    pack.set("items", entries); output.add(pack); totalBytes += bytes;
                } catch (IOException | RuntimeException ignored) { /* One malformed pack must not expose its files or hide valid packs. */ }
            }
        } catch (IOException | RuntimeException ignored) { /* No configured base pack is a valid empty catalog. */ }
        return output;
    }

    private byte[] diskFile(String id, String file) throws IOException {
        if (!id.startsWith("builtin-") || !safeId(id) || !validFilename(file)) throw notFound();
        Path path = directory.resolve(id).resolve("items").resolve(file).normalize();
        if (!Files.isRegularFile(path) || Files.size(path) < 1 || Files.size(path) > StickerPackImages.MAX_BYTES || !inside(path)) throw notFound();
        byte[] bytes = Files.readAllBytes(path); if (bytes.length > StickerPackImages.MAX_BYTES) throw notFound(); return bytes;
    }
    private boolean inside(Path path) throws IOException {
        // Resolve against the configured root as well as the subdirectory: a linked sticker-packs folder cannot escape MEDIA_PACK_DIRECTORY.
        Path root = directory.getParent().toRealPath(), actual = path.toRealPath();
        return actual.startsWith(root) && actual.startsWith(directory.toRealPath());
    }
    private static String mime(String filename) {
        return switch (filename.substring(filename.lastIndexOf('.') + 1)) {
            case "png" -> "image/png"; case "jpg" -> "image/jpeg"; case "webp" -> "image/webp"; case "gif" -> "image/gif"; default -> throw notFound();
        };
    }
    private static boolean validFilename(String value) { return value != null && value.matches("[a-f0-9]{64}\\.(png|jpg|webp|gif)"); }
    private static boolean safeId(String value) { return value != null && value.matches("[a-z0-9][a-z0-9_-]{0,99}"); }
    private Pack require(String id, boolean lock) {
        if (builtin(id)) {
            diskDetail(id);
            throw new ApiException(HttpStatus.CONFLICT, "STICKER_BUILTIN_READ_ONLY", "这是随版本发布的内置表情包，可查看和预览；编辑、下架或删除需更新内置资源。");
        }
        validateId(id); var rows = jdbc.query("SELECT * FROM sticker_packs WHERE id=? AND status<>'deleted'" + (lock ? " FOR UPDATE" : ""), this::pack, id);
        if (rows.isEmpty()) throw notFound(); return rows.getFirst();
    }
    private Pack pack(ResultSet row, int n) throws SQLException {
        return new Pack(row.getString("id"), row.getString("name"), row.getString("description"), row.getString("status"), row.getLong("revision"),
                row.getTimestamp("created_at").toInstant(), row.getTimestamp("updated_at").toInstant());
    }
    private List<Item> items(Pack pack) {
        return jdbc.query("SELECT id,name,tags_json,mime_type,byte_size,width,height,sha256 FROM sticker_pack_items WHERE pack_id=? ORDER BY sort_index,id", (row, n) ->
                new Item(row.getString("id"), row.getString("name"), readTags(row.getString("tags_json")), row.getString("mime_type"), row.getInt("byte_size"),
                        row.getInt("width"), row.getInt("height"), row.getString("sha256"), pack.status().equals("published") ? url(pack.id(), row.getString("sha256"), row.getString("mime_type")) : null), pack.id());
    }
    private Detail detail(Pack value) { var entries = items(value); return new Detail(summary(value, entries), entries); }
    private static boolean builtin(String id) { return id != null && id.startsWith("builtin-"); }
    private Detail diskDetail(String id) {
        if (!safeId(id)) throw notFound();
        return diskPacks().stream().filter(node -> id.equals(node.path("id").asText())).findFirst()
                .map(this::diskDetail).orElseThrow(StickerPackService::notFound);
    }
    private Detail diskDetail(ObjectNode node) {
        var entries = mapper.convertValue(node.path("items"), new TypeReference<List<Item>>() { });
        var updated = Instant.parse(node.path("updatedAt").asText());
        var summary = new Summary(node.path("id").asText(), node.path("name").asText(), node.path("description").asText(),
                "published", node.path("revision").asLong(), entries.size(), node.path("byteSize").asLong(),
                node.path("coverUrl").asText(), updated, updated, "builtin");
        return new Detail(summary, List.copyOf(entries));
    }
    private Summary summary(Pack value, List<Item> items) { return new Summary(value.id(), value.name(), value.description(), value.status(), value.revision(), items.size(),
            items.stream().mapToLong(Item::byteSize).sum(), items.isEmpty() ? null : items.getFirst().url(), value.createdAt(), value.updatedAt()); }
    private AdminMediaModels.Content content(ResultSet row, int n) throws SQLException { return new AdminMediaModels.Content(row.getBytes(1), row.getString(2), row.getString(3)); }
    private void touch(String actor, String id, String status) { jdbc.update("UPDATE sticker_packs SET status=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=?", status, Timestamp.from(Instant.now(clock)), actor, id); }
    private long count(String sql, Object... args) { Long result = jdbc.queryForObject(sql, Long.class, args); return result == null ? 0 : result; }
    private String json(List<String> value) { try { return mapper.writeValueAsString(value); } catch (IOException impossible) { throw invalid(); } }
    private List<String> readTags(String value) { try { return mapper.readValue(value, new TypeReference<List<String>>() { }); } catch (IOException failure) { throw invalid(); } }
    private static List<String> tags(List<String> value) {
        if (value == null || value.size() > 12) throw invalid(); var result = new LinkedHashSet<String>();
        for (var tag : value) result.add(text(tag, 30, false)); return List.copyOf(result);
    }
    private static void validate(Input value) { if (value == null) throw invalid(); text(value.name(), 60, false); text(description(value), 300, true); }
    private static String description(Input value) { return value.description() == null ? "" : value.description().strip(); }
    private static String text(String value, int max, boolean empty) {
        if (value == null || value.strip().length() > max || !empty && value.strip().isEmpty() || value.codePoints().anyMatch(Character::isISOControl)) throw invalid(); return value.strip();
    }
    private static String url(String id, String hash, String mime) { return PREFIX + id + "/items/" + hash + "." + StickerPackImages.extension(mime); }
    private static void validateId(String value) { if (value == null || !value.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")) throw notFound(); }
    private static void revision(Pack value, Long expected) { if (expected == null || expected != value.revision() || value.revision() >= 9_007_199_254_740_991L) throw conflict(); }
    private static void editable(Pack value) { if (value.status().equals("published")) throw new ApiException(HttpStatus.CONFLICT, "STICKER_PUBLISHED", "请先下架表情包，再编辑或删除。"); }
    private static ApiException invalid() { return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "请检查表情包名称、说明、标签和分页参数。"); }
    private static ApiException conflict() { return new ApiException(HttpStatus.CONFLICT, "STICKER_CONFLICT", "表情包已被其他管理员修改，请刷新后重试。"); }
    private static ApiException capacity() { return new ApiException(HttpStatus.CONFLICT, "STICKER_CAPACITY", "最多保留100个表情包，每包最多200张、30 MiB，请清理后重试。"); }
    private static ApiException notFound() { return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "表情包或图片不存在。"); }
}
