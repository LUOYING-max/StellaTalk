package com.stellatalk.backend.media;

import static org.junit.jupiter.api.Assertions.*;
import static com.stellatalk.backend.media.StickerPackModels.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.*;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;

class StickerPackServiceTest {
    @TempDir Path directory;
    final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    JdbcTemplate jdbc; TransactionTemplate tx; StickerPackService service;
    String png;
    @BeforeEach void setup() throws Exception {
        var source = new DriverManagerDataSource("jdbc:h2:mem:stickers" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1", "sa", "");
        new ResourceDatabasePopulator(new FileSystemResource("src/main/resources/db/migration/V26__downloadable_sticker_packs.sql")).execute(source);
        jdbc = new JdbcTemplate(source); tx = new TransactionTemplate(new DataSourceTransactionManager(source));
        service = new StickerPackService(jdbc, mapper, Clock.systemUTC(), directory.toString()); png = image(3, 4, 1, "png");
    }
    String image(int width, int height, int pixel, String type) throws Exception {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB); image.setRGB(0, 0, 0xff000000 | pixel);
        var bytes = new ByteArrayOutputStream(); ImageIO.write(image, type, bytes);
        return "data:image/" + type + ";base64," + Base64.getEncoder().encodeToString(bytes.toByteArray());
    }
    Detail create() { return tx.execute(status -> service.create("admin", new Input(" 新表情包 ", " 说明 ", null))); }
    Detail add(Detail pack, String client, String source) {
        return tx.execute(status -> service.add("admin", pack.pack().id(), new Upload(client, "开心", List.of(" 中文 空格 "), source, pack.pack().revision())));
    }
    void code(String expected, Runnable action) { assertEquals(expected, assertThrows(ApiException.class, action::run).getCode()); }

    @Test void wholePackPublishesAndOldImagesSurviveWithdrawEditAndSoftDelete() throws Exception {
        var draft = create(); String id = draft.pack().id();
        assertEquals("新表情包", draft.pack().name()); assertEquals("draft", draft.pack().status());
        code("STICKER_EMPTY", () -> tx.execute(status -> service.publish("admin", id, 1L)));
        var uploaded = add(draft, UUID.randomUUID().toString(), png); var first = uploaded.items().getFirst();
        assertEquals(2, uploaded.pack().revision()); assertEquals(1, uploaded.pack().itemCount()); assertNull(first.url());
        String filename = first.sha256() + ".png";
        assertEquals(0, service.manifest().path("packs").size()); code("NOT_FOUND", () -> service.publicContent(id, filename));
        var live = tx.execute(status -> service.publish("admin", id, 2L));
        assertEquals(3, live.pack().revision()); assertEquals(live.items().getFirst().url(), live.pack().coverUrl());
        var node = service.manifest().path("packs").get(0); assertEquals(1, node.path("itemCount").asInt()); assertFalse(node.has("status"));
        byte[] published = service.publicContent(id, filename).bytes();
        code("STICKER_PUBLISHED", () -> tx.execute(status -> service.update("admin", id, new Input("编辑", "", 3L))));
        code("STICKER_PUBLISHED", () -> tx.executeWithoutResult(status -> service.delete("admin", id, 3L)));
        var withdrawn = tx.execute(status -> service.withdraw("admin", id, 3L)); assertEquals(0, service.manifest().path("packs").size());
        var removed = tx.execute(status -> service.remove("admin", id, first.id(), withdrawn.pack().revision()));
        assertTrue(removed.items().isEmpty()); assertArrayEquals(published, service.publicContent(id, filename).bytes());
        var replacement = add(removed, UUID.randomUUID().toString(), image(4, 5, 8, "png"));
        var again = tx.execute(status -> service.publish("admin", id, replacement.pack().revision()));
        assertNotEquals(filename, again.items().getFirst().sha256() + ".png");
        var hidden = tx.execute(status -> service.withdraw("admin", id, again.pack().revision()));
        tx.executeWithoutResult(status -> service.delete("admin", id, hidden.pack().revision()));
        assertEquals(0, service.list("", "", 0, 24).total()); code("NOT_FOUND", () -> service.get(id));
        assertArrayEquals(published, service.publicContent(id, filename).bytes());
        code("NOT_FOUND", () -> service.publicContent(id, first.sha256() + ".jpg"));
    }

    @Test void lostUploadResponseCanRetryWithoutDuplicateOrAdvancingRevision() {
        var draft = create(); String client = UUID.randomUUID().toString(); var saved = add(draft, client, png);
        var retry = add(draft, client, png); assertEquals(saved, retry); assertEquals(1, retry.items().size());
        code("STICKER_CONFLICT", () -> tx.execute(status -> service.add("admin", draft.pack().id(), new Upload(client, "不同内容", List.of(), png, 1L))));
        code("STICKER_CONFLICT", () -> tx.execute(status -> service.update("admin", draft.pack().id(), new Input("旧页面", "", 1L))));
        code("STICKER_DUPLICATE", () -> add(saved, UUID.randomUUID().toString(), png));
        assertEquals(2, service.get(draft.pack().id()).pack().revision());
    }

    @Test void validationRejectsUntrustedFormatsOversizePayloadsAndUnsafeMetadata() throws Exception {
        var pack = create();
        for (String value : List.of("https://invalid.test/a.png", "data:image/gif;base64,R0lGODlh", "data:image/svg+xml;base64,PHN2Zy8+", "data:image/png;base64,iVBORw0KGgo=",
                png.replace("image/png", "image/jpeg"), image(2049, 1, 1, "png"), "data:image/png;base64," + "A".repeat(StickerPackImages.MAX_DATA_URL)))
            code("STICKER_INVALID_IMAGE", () -> add(pack, UUID.randomUUID().toString(), value));
        code("VALIDATION", () -> service.create("admin", new Input(" ", "", null)));
        code("VALIDATION", () -> service.create("admin", new Input("名称", "x".repeat(301), null)));
        code("VALIDATION", () -> service.add("admin", pack.pack().id(), new Upload(UUID.randomUUID().toString(), "名\n称", List.of(), png, 1L)));
        code("VALIDATION", () -> service.add("admin", pack.pack().id(), new Upload(UUID.randomUUID().toString(), "名字", Collections.nCopies(13, "a"), png, 1L)));
        code("NOT_FOUND", () -> service.get("../manifest.json")); code("VALIDATION", () -> service.list("", "deleted", 0, 24));
        code("STICKER_NOT_PUBLISHED", () -> service.withdraw("admin", pack.pack().id(), 1L));
    }

    @Test void limitsCountTheEntirePackAndDeletingOneItemFreesItsSlot() {
        var pack = add(create(), UUID.randomUUID().toString(), png); String id = pack.pack().id(), seed = pack.items().getFirst().id();
        for (int n = 1; n < 200; n++) jdbc.update("INSERT INTO sticker_pack_items (pack_id,id,client_id,name,tags_json,sort_index,mime_type,byte_size,width,height,sha256,content) SELECT pack_id,?,?,name,tags_json,?,mime_type,byte_size,width,height,?,content FROM sticker_pack_items WHERE pack_id=? AND id=?",
                UUID.randomUUID().toString(), UUID.randomUUID().toString(), n + 1, String.format("%064x", n), id, seed);
        code("STICKER_CAPACITY", () -> add(pack, UUID.randomUUID().toString(), png));
        var removed = tx.execute(status -> service.remove("admin", id, seed, 2L));
        var full = add(removed, UUID.randomUUID().toString(), png);
        assertEquals(200, full.pack().itemCount());
        var underCountLimit = tx.execute(status -> service.remove("admin", id, full.items().getFirst().id(), full.pack().revision()));
        assertEquals(199, underCountLimit.pack().itemCount());
        jdbc.update("UPDATE sticker_pack_items SET byte_size=200000 WHERE pack_id=?", id);
        var current = service.get(id);
        code("STICKER_CAPACITY", () -> add(current, UUID.randomUUID().toString(), png));
    }

    @Test void competingUploadsWithOneRevisionHaveOnlyOneWinner() throws Exception {
        var pack = create(); String other = image(4, 5, 2, "png"); var executor = Executors.newFixedThreadPool(2); var start = new CountDownLatch(1);
        try {
            var futures = new ArrayList<Future<String>>();
            for (String source : List.of(png, other)) futures.add(executor.submit(() -> { start.await(); try { add(pack, UUID.randomUUID().toString(), source); return "ok"; } catch (ApiException failure) { return failure.getCode(); } }));
            start.countDown(); var outcomes = new HashSet<String>(); for (var result : futures) outcomes.add(result.get(10, TimeUnit.SECONDS));
            assertEquals(Set.of("ok", "STICKER_CONFLICT"), outcomes); assertEquals(1, service.get(pack.pack().id()).items().size());
        } finally { executor.shutdownNow(); }
    }

    ObjectNode base(String source) throws Exception {
        String mime = source.substring(5, source.indexOf(';')); byte[] bytes = Base64.getDecoder().decode(source.split(",")[1]);
        var image = StickerPackImages.disk(bytes, mime); String filename = image.sha256() + "." + StickerPackImages.extension(mime);
        Path folder = directory.resolve("sticker-packs/builtin-stickers-1119/items"); Files.createDirectories(folder); Files.write(folder.resolve(filename), bytes);
        var root = mapper.createObjectNode().put("version", 1); var pack = root.putArray("packs").addObject().put("id", "builtin-stickers-1119").put("name", "基础包")
                .put("description", "基础表情").put("revision", 1).put("updatedAt", "2026-11-19T00:00:00Z").put("itemCount", 1).put("byteSize", bytes.length);
        String url = "/media-packs/sticker-packs/builtin-stickers-1119/items/" + filename; pack.put("coverUrl", url);
        pack.putArray("items").addObject().put("id", "basic-001").put("name", "开心").put("url", url).put("mimeType", mime)
                .put("byteSize", bytes.length).put("width", image.width()).put("height", image.height()).put("sha256", image.sha256()).putArray("tags").add("开心");
        writeBase(root); return root;
    }
    void writeBase(ObjectNode root) throws Exception { Files.writeString(directory.resolve("sticker-packs/manifest.json"), root.toString()); }

    @Test void operatorCatalogIsMergedWithPublishedPacksAndGifRemainsReadable() throws Exception {
        var root = base(image(2, 3, 2, "gif")); var pack = root.path("packs").get(0); String file = pack.path("items").get(0).path("url").asText().substring(pack.path("items").get(0).path("url").asText().lastIndexOf('/') + 1);
        assertEquals(1, service.manifest().path("packs").size()); assertEquals("image/gif", service.publicContent("builtin-stickers-1119", file).mimeType());
        var uploaded = add(create(), UUID.randomUUID().toString(), png); tx.execute(status -> service.publish("admin", uploaded.pack().id(), uploaded.pack().revision()));
        assertEquals(2, service.manifest().path("packs").size());
        code("NOT_FOUND", () -> service.publicContent("../outside", file)); code("NOT_FOUND", () -> service.publicContent("builtin-stickers-1119", "../manifest.json"));
        code("NOT_FOUND", () -> service.publicContent("builtin-stickers-1119", file.replace(".gif", ".png")));
    }

    @Test void diskPacksAreAdminVisibleSearchablePreviewableAndReadOnly() throws Exception {
        var disk = base(png).path("packs").get(0);
        String diskSource = Files.readString(directory.resolve("sticker-packs/manifest.json"));
        String id = disk.path("id").asText(), itemId = disk.path("items").get(0).path("id").asText();
        var listed = service.list("基础", "published", 0, 24);
        assertEquals(1, listed.total());
        assertEquals("builtin", listed.items().getFirst().source());
        assertEquals(id, listed.items().getFirst().id());
        assertEquals(0, service.list("", "draft", 0, 24).total());
        assertEquals(0, service.list("不存在", "", 0, 24).total());
        var detail = service.get(id);
        assertEquals("published", detail.pack().status());
        assertEquals(1, detail.items().size());
        assertEquals(itemId, detail.items().getFirst().id());
        assertArrayEquals(Base64.getDecoder().decode(png.split(",")[1]), service.content(id, itemId).bytes());
        code("NOT_FOUND", () -> service.content(id, "missing"));
        code("STICKER_BUILTIN_READ_ONLY", () -> tx.execute(status -> service.update("admin", id, new Input("假编辑", "", 1L))));
        code("STICKER_BUILTIN_READ_ONLY", () -> tx.execute(status -> service.add("admin", id, new Upload(UUID.randomUUID().toString(), "图片", List.of(), png, 1L))));
        code("STICKER_BUILTIN_READ_ONLY", () -> tx.execute(status -> service.remove("admin", id, itemId, 1L)));
        code("STICKER_BUILTIN_READ_ONLY", () -> tx.execute(status -> service.publish("admin", id, 1L)));
        code("STICKER_BUILTIN_READ_ONLY", () -> tx.execute(status -> service.withdraw("admin", id, 1L)));
        code("STICKER_BUILTIN_READ_ONLY", () -> tx.executeWithoutResult(status -> service.delete("admin", id, 1L)));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM sticker_packs", Integer.class));
        var uploaded = add(create(), UUID.randomUUID().toString(), png);
        tx.execute(status -> service.publish("admin", uploaded.pack().id(), uploaded.pack().revision()));
        var first = service.list("", "published", 0, 1);
        var second = service.list("", "published", 1, 1);
        assertEquals(2, first.total());
        assertEquals(2, second.total());
        assertNotEquals(first.items().getFirst().id(), second.items().getFirst().id());
        assertEquals(Set.of("builtin", "uploaded"), Set.of(first.items().getFirst().source(), second.items().getFirst().source()));
        assertEquals(diskSource, Files.readString(directory.resolve("sticker-packs/manifest.json")));
        assertEquals(id, service.manifest().path("packs").get(0).path("id").asText());
    }

    @Test void malformedCoverPathHashMimeCountsAndItemIdsAreOmittedFromThePublicCatalog() throws Exception {
        var original = base(png);
        for (String field : List.of("coverUrl", "itemCount", "byteSize", "id")) {
            var root = original.deepCopy(); var pack = (ObjectNode) root.path("packs").get(0);
            if (field.equals("itemCount") || field.equals("byteSize")) pack.put(field, 999); else pack.put(field, "../../private");
            writeBase(root); assertEquals(0, service.manifest().path("packs").size(), field);
        }
        for (String field : List.of("id", "url", "sha256", "mimeType", "width", "height", "byteSize")) {
            var root = original.deepCopy(); var item = (ObjectNode) root.path("packs").get(0).path("items").get(0);
            if (Set.of("width", "height", "byteSize").contains(field)) item.put(field, 999); else item.put(field, "../../private");
            writeBase(root); assertEquals(0, service.manifest().path("packs").size(), field);
        }
        writeBase(original); String url = original.path("packs").get(0).path("items").get(0).path("url").asText(); String file = url.substring(url.lastIndexOf('/') + 1);
        Files.write(directory.resolve("sticker-packs/builtin-stickers-1119/items/" + file), new byte[] {1, 2, 3});
        assertEquals(0, service.manifest().path("packs").size()); code("NOT_FOUND", () -> service.publicContent("builtin-stickers-1119", file));
    }

    @Test void shippedDailyPackPassesTheSameValidationAsAnOperatorCatalog() {
        var bundled = new StickerPackService(jdbc, mapper, Clock.systemUTC(), "../public/media-packs");
        var packs = bundled.manifest().path("packs");
        var pack = java.util.stream.StreamSupport.stream(packs.spliterator(), false)
                .filter(value -> value.path("id").asText().equals("builtin-stickers-1119")).findFirst().orElseThrow();
        assertEquals(69, pack.path("itemCount").asInt());
        assertEquals(69, pack.path("items").size());
        long bytes = 0;
        for (var item : pack.path("items")) {
            String url = item.path("url").asText();
            var content = bundled.publicContent("builtin-stickers-1119", url.substring(url.lastIndexOf('/') + 1));
            assertEquals(item.path("byteSize").asLong(), content.bytes().length);
            assertEquals(item.path("mimeType").asText(), content.mimeType());
            bytes += content.bytes().length;
        }
        assertEquals(pack.path("byteSize").asLong(), bytes);
    }
}
