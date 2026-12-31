package com.stellatalk.backend.media;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.common.ApiException;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;

class AdminPetCatalogServiceTest {
    static final String BUILTIN = "character-dusk-star";
    static final String MIGRATIONS = "src/main/resources/db/migration/";
    final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    DriverManagerDataSource source;
    JdbcTemplate jdbc;
    TransactionTemplate tx;
    AdminPetService pets;

    @BeforeEach void setup() {
        source = new DriverManagerDataSource("jdbc:h2:mem:pet-catalog" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1", "sa", "");
        migrate("V16__administrator_media_library.sql", "V24__builtin_media_overrides_and_pets.sql", "V29__pet_layout_and_builtin_names.sql");
        jdbc = new JdbcTemplate(source);
        tx = new TransactionTemplate(new DataSourceTransactionManager(source));
        pets = new AdminPetService(jdbc, mapper, Clock.systemUTC());
    }

    void migrate(String... files) {
        var migrations = new ArrayList<FileSystemResource>();
        for (String file : files) migrations.add(new FileSystemResource(MIGRATIONS + file));
        new ResourceDatabasePopulator(migrations.toArray(FileSystemResource[]::new)).execute(source);
    }

    static String image(int width, int height) throws Exception {
        var bitmap = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        bitmap.setRGB(0, 0, 0xffabcdef);
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(bitmap, "png", bytes);
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(bytes.toByteArray());
    }

    void code(String expected, Runnable action) {
        assertEquals(expected, assertThrows(ApiException.class, action::run).getCode());
    }

    @Test void builtinsAreSearchableAndPaginatedWithStableIdsAndPersistedNameOverrides() {
        assertEquals(24, pets.list("", "published", 0, 100).total());
        assertEquals(0, pets.list("", "draft", 0, 24).total());
        assertEquals(0, pets.list("", "withdrawn", 0, 24).total());
        assertEquals(BUILTIN, pets.list("暮星", "published", 0, 24).items().getFirst().id());
        Set<String> ids = new HashSet<>();
        for (int page = 0; page < 3; page++)
            for (var item : pets.list("", "", page, 10).items()) assertTrue(ids.add(item.id()));
        assertEquals(24, ids.size());
        assertTrue(pets.list("", "", 100_000, 24).items().isEmpty());

        var original = pets.get(BUILTIN);
        assertEquals("builtin", original.source());
        assertEquals("atlas", original.layout());
        assertNull(original.imageUrl());
        assertEquals(0, original.revision());
        var renamed = tx.execute(status -> pets.update("admin", BUILTIN, new AdminPetService.Input(" 新的暮星 ", null, 0L)));
        assertEquals("新的暮星", renamed.name());
        assertEquals(1, renamed.revision());
        assertEquals(original.sha256(), renamed.sha256());
        assertEquals(original.width(), renamed.width());
        assertEquals(original.height(), renamed.height());
        assertEquals("published", renamed.status());
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM administrator_pets", Integer.class));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM builtin_pet_overrides", Integer.class));
        assertEquals("新的暮星", new AdminPetService(jdbc, mapper, Clock.systemUTC()).get(BUILTIN).name());
        code("MEDIA_CONFLICT", () -> tx.execute(status -> pets.update("other-admin", BUILTIN, new AdminPetService.Input("旧修改", null, 0L))));

        var manifest = pets.manifest();
        assertEquals(0, manifest.path("items").size());
        assertEquals(24, manifest.path("builtins").size());
        var listed = java.util.stream.StreamSupport.stream(manifest.path("builtins").spliterator(), false)
                .filter(item -> item.path("id").asText().equals(BUILTIN)).findFirst().orElseThrow();
        assertEquals("新的暮星", listed.path("name").asText());
        assertEquals("atlas", listed.path("layout").asText());
        assertEquals(1, listed.path("revision").asLong());
    }

    @Test void builtinsRejectImageLayoutAndLifecycleChanges() throws Exception {
        String png = image(512, 256);
        code("MEDIA_BUILTIN_READ_ONLY", () -> tx.execute(status -> pets.update("admin", BUILTIN, new AdminPetService.Input("换图", png, 0L, "atlas"))));
        code("MEDIA_BUILTIN_READ_ONLY", () -> tx.execute(status -> pets.update("admin", BUILTIN, new AdminPetService.Input("换布局", null, 0L, "single"))));
        code("MEDIA_BUILTIN_READ_ONLY", () -> pets.publish("admin", BUILTIN, 0L));
        code("MEDIA_BUILTIN_READ_ONLY", () -> pets.withdraw("admin", BUILTIN, 0L));
        code("MEDIA_BUILTIN_READ_ONLY", () -> pets.delete("admin", BUILTIN, 0L));
        code("MEDIA_BUILTIN_READ_ONLY", () -> pets.content(BUILTIN));
        code("NOT_FOUND", () -> pets.publicContent(BUILTIN, null));
        assertEquals(0, pets.get(BUILTIN).revision());
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM builtin_pet_overrides", Integer.class));
    }

    @Test void uploadedAtlasesKeepTheirOriginalBytesAndLayoutThroughPublishRenameAndReplacement() throws Exception {
        String atlas = image(512, 256);
        var draft = tx.execute(status -> pets.create("admin", new AdminPetService.Input("动作小猫", atlas, null, "atlas")));
        assertEquals("uploaded", draft.source());
        assertEquals("atlas", draft.layout());
        assertArrayEquals(Base64.getDecoder().decode(atlas.split(",")[1]), pets.content(draft.id()).bytes());
        var live = tx.execute(status -> pets.publish("admin", draft.id(), draft.revision()));
        assertEquals("atlas", pets.manifest().path("items").get(0).path("layout").asText());
        var renamed = tx.execute(status -> pets.update("admin", live.id(), new AdminPetService.Input("改名动作猫", null, live.revision())));
        assertEquals("atlas", renamed.layout());
        assertEquals(live.sha256(), renamed.sha256());
        code("MEDIA_PUBLISHED", () -> tx.execute(status -> pets.update("admin", live.id(), new AdminPetService.Input("改布局", null, renamed.revision(), "single"))));
        var hidden = tx.execute(status -> pets.withdraw("admin", live.id(), renamed.revision()));
        String replacement = image(1536, 768);
        var edited = tx.execute(status -> pets.update("admin", live.id(), new AdminPetService.Input("完整图集", replacement, hidden.revision())));
        assertEquals("atlas", edited.layout());
        assertEquals(1536, edited.width());
        assertEquals(768, edited.height());
        assertArrayEquals(Base64.getDecoder().decode(replacement.split(",")[1]), pets.content(edited.id()).bytes());
        assertArrayEquals(Base64.getDecoder().decode(atlas.split(",")[1]), pets.publicContent(live.id(), live.sha256()).bytes());
    }

    @Test void atlasGridValidationAndOptionalLayoutRemainBackwardCompatible() throws Exception {
        for (int[] dimensions : List.of(new int[]{1, 1}, new int[]{8, 2}, new int[]{4, 4}, new int[]{6, 3})) {
            String invalid = image(dimensions[0], dimensions[1]);
            code("MEDIA_INVALID_IMAGE", () -> pets.create("admin", new AdminPetService.Input("错图集", invalid, null, "atlas")));
        }
        String single = image(2, 3);
        var draft = tx.execute(status -> pets.create("admin", new AdminPetService.Input("旧请求", single, null)));
        assertEquals("single", draft.layout());
        code("VALIDATION", () -> pets.create("admin", new AdminPetService.Input("错误布局", single, null, "html")));
        code("MEDIA_INVALID_IMAGE", () -> tx.execute(status -> pets.update("admin", draft.id(), new AdminPetService.Input("布局校验", null, draft.revision(), "atlas"))));
        assertEquals("single", pets.get(draft.id()).layout());
        String grid = image(4, 2);
        var gridDraft = tx.execute(status -> pets.create("admin", new AdminPetService.Input("单图", grid, null)));
        var converted = tx.execute(status -> pets.update("admin", gridDraft.id(), new AdminPetService.Input("动作图集", null, gridDraft.revision(), "atlas")));
        assertEquals("atlas", converted.layout());
        assertEquals(gridDraft.sha256(), converted.sha256());
    }

    @Test void atlasCapabilityFilteringPreservesBuiltinNamesAndHistoricalPublishedImageBytes() throws Exception {
        String atlas = image(512, 256), single = image(2, 3);
        var atlasDraft = tx.execute(status -> pets.create("admin", new AdminPetService.Input("图集", atlas, null, "atlas")));
        var atlasLive = tx.execute(status -> pets.publish("admin", atlasDraft.id(), atlasDraft.revision()));
        var singleDraft = tx.execute(status -> pets.create("admin", new AdminPetService.Input("单图", single, null)));
        var singleLive = tx.execute(status -> pets.publish("admin", singleDraft.id(), singleDraft.revision()));
        tx.execute(status -> pets.update("admin", BUILTIN, new AdminPetService.Input("兼容改名", null, 0L)));
        byte[] historicalBytes = pets.publicContent(atlasLive.id(), atlasLive.sha256()).bytes();
        var legacy = pets.manifest(false);
        var capable = pets.manifest(true);
        assertEquals(1, legacy.path("items").size());
        assertEquals(singleLive.id(), legacy.path("items").get(0).path("id").asText());
        assertEquals("single", legacy.path("items").get(0).path("layout").asText());
        assertEquals(2, capable.path("items").size());
        assertEquals(capable.path("builtins"), legacy.path("builtins"));
        assertTrue(java.util.stream.StreamSupport.stream(capable.path("items").spliterator(), false)
                .anyMatch(item -> item.path("id").asText().equals(atlasLive.id()) && item.path("layout").asText().equals("atlas")));
        assertArrayEquals(historicalBytes, pets.publicContent(atlasLive.id(), atlasLive.sha256()).bytes());
        assertEquals("atlas", pets.get(atlasLive.id()).layout());
        var withdrawn = tx.execute(status -> pets.withdraw("admin", atlasLive.id(), atlasLive.revision()));
        tx.executeWithoutResult(status -> pets.delete("admin", atlasLive.id(), withdrawn.revision()));
        assertArrayEquals(historicalBytes, pets.publicContent(atlasLive.id(), atlasLive.sha256()).bytes());
        assertEquals("atlas", jdbc.queryForObject("SELECT layout FROM administrator_pets WHERE id=?", String.class, atlasLive.id()));
    }

    @Test void concurrentBuiltinRenamesHaveOneWinnerAndNeverCreateUploadedPets() throws Exception {
        try (var executor = Executors.newFixedThreadPool(2)) {
            var start = new CountDownLatch(1);
            var results = new ArrayList<java.util.concurrent.Future<String>>();
            for (int index = 0; index < 2; index++) {
                String name = "并发名称" + index;
                results.add(executor.submit(() -> {
                    start.await();
                    try { tx.execute(status -> pets.update("admin", BUILTIN, new AdminPetService.Input(name, null, 0L))); return "ok"; }
                    catch (ApiException failure) { return failure.getCode(); }
                }));
            }
            start.countDown();
            Set<String> outcomes = new HashSet<>();
            for (var result : results) outcomes.add(result.get(10, TimeUnit.SECONDS));
            assertEquals(Set.of("ok", "MEDIA_CONFLICT"), outcomes);
            assertEquals(1, pets.get(BUILTIN).revision());
            assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM administrator_pets", Integer.class));
        }
    }

    @Test void packagedRegistryMatchesEveryStableClientPetIdAndImageMetadata() throws Exception {
        var registry = BuiltinPetCatalog.load(mapper);
        String client = Files.readString(Path.of("../src/core/pet/catalog.ts"));
        var matcher = Pattern.compile("id: \\\"([^\\\"]+)\\\"").matcher(client);
        Set<String> expected = new HashSet<>();
        while (matcher.find()) expected.add(matcher.group(1));
        assertEquals(expected, registry.keySet());
        for (var entry : registry.values()) {
            assertEquals("atlas", entry.layout());
            assertEquals(entry.height() * 2, entry.width());
            assertTrue(entry.byteSize() > 0);
            assertTrue(entry.sha256().matches("[a-f0-9]{64}"));
        }
    }

    @Test void migrationPreservesExistingUploadedRowsAndDefaultsTheirLayoutToSingle() throws Exception {
        var legacy = new DriverManagerDataSource("jdbc:h2:mem:legacy-pets" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1", "sa", "");
        new ResourceDatabasePopulator(new FileSystemResource(MIGRATIONS + "V16__administrator_media_library.sql"),
                new FileSystemResource(MIGRATIONS + "V24__builtin_media_overrides_and_pets.sql")).execute(legacy);
        var previous = new JdbcTemplate(legacy);
        String id = UUID.randomUUID().toString();
        byte[] bytes = Base64.getDecoder().decode(image(2, 3).split(",")[1]);
        var now = java.sql.Timestamp.from(java.time.Instant.now());
        previous.update("INSERT INTO administrator_pets (id,name,status,revision,mime_type,byte_size,width,height,sha256,content,created_at,updated_at,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                id, "已有宠物", "published", 3, "image/png", bytes.length, 2, 3, "a".repeat(64), bytes, now, now, "admin", "admin");
        new ResourceDatabasePopulator(new FileSystemResource(MIGRATIONS + "V29__pet_layout_and_builtin_names.sql")).execute(legacy);
        var upgraded = new AdminPetService(previous, mapper, Clock.systemUTC());
        var original = upgraded.get(id);
        assertEquals("single", original.layout());
        assertEquals("uploaded", original.source());
        assertEquals("published", original.status());
        assertEquals(3, original.revision());
        assertArrayEquals(bytes, upgraded.content(id).bytes());
        assertEquals(0, previous.queryForObject("SELECT COUNT(*) FROM builtin_pet_overrides", Integer.class));
    }
}
