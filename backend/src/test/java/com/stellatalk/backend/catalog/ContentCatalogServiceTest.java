package com.stellatalk.backend.catalog;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.stellatalk.backend.common.ApiException;
import java.time.Clock;
import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;

class ContentCatalogServiceTest {
    ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    ContentCatalogService service;
    TransactionTemplate tx;
    @BeforeEach void setup() {
        var source = new DriverManagerDataSource("jdbc:h2:mem:content" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V28__administrator_content_catalog.sql")).execute(source);
        service = new ContentCatalogService(new JdbcTemplate(source), mapper, Clock.systemUTC());
        tx = new TransactionTemplate(new DataSourceTransactionManager(source));
    }
    ObjectNode personality(String id) {
        return mapper.createObjectNode().put("id", id).put("name", "新性格").put("audience", "female").put("category", "modern")
                .put("genre", "日常").put("avatar", "✨").put("tagline", "一句话简介").put("description", "伙伴简介").put("systemPrompt", "性格正文").put("temperature", 0.7);
    }
    ObjectNode theme(String id) {
        var value = mapper.createObjectNode().put("schemaVersion", 1).put("id", id).put("name", "青色主题").put("mode", "light").put("effect", "none").put("radius", 20);
        value.putObject("colors").put("background", "#ffffff").put("text", "#222222").put("accent", "#118888"); return value;
    }
    ContentCatalogService.Item create(String kind, ObjectNode payload) { return tx.execute(s -> service.create("admin-a", kind, new ContentCatalogService.Input(payload, null))); }
    ContentCatalogService.Item action(ContentCatalogService.Item item, String action) { return tx.execute(s -> service.transition("admin-b", item.kind(), item.id(), action, item.revision())); }
    void code(String expected, Runnable work) { assertEquals(expected, assertThrows(ApiException.class, work::run).getCode()); }
    @Test void builtinEditsStayDraftUntilPublishedAndWithdrawingDoesNotRestoreFallback() {
        assertEquals(22, service.list("personalities").size());
        var original = service.list("personalities").getFirst();
        var payload = (ObjectNode) original.payload().deepCopy(); payload.put("name", "新版名字");
        var edited = tx.execute(s -> service.update("admin", "personalities", original.id(), new ContentCatalogService.Input(payload, 0L)));
        assertEquals("draft", edited.status()); assertTrue(edited.available()); assertEquals(1, edited.revision());
        assertEquals(original.name(), service.manifest("personalities").path("items").get(0).path("name").asText());
        code("CATALOG_CONFLICT", () -> tx.execute(s -> service.update("admin", "personalities", original.id(), new ContentCatalogService.Input(payload, 0L))));
        var live = action(edited, "publish"); assertEquals("新版名字", service.manifest("personalities").path("items").get(0).path("name").asText());
        var withdrawn = action(live, "withdraw"); assertEquals(21, service.manifest("personalities").path("items").size());
        assertFalse(withdrawn.available()); code("CATALOG_PUBLISHED", () -> action(withdrawn, "delete"));
        action(withdrawn, "publish"); assertEquals(22, service.manifest("personalities").path("items").size());
    }
    @Test void themeAndNewPersonalityLifecyclePersistsAndKeepsPublishedSnapshotDuringEdits() {
        for (String kind : new String[]{"themes", "personalities"}) {
            var draft = create(kind, kind.equals("themes") ? theme("theme-test") : personality("personality-test"));
            assertFalse(draft.available()); assertEquals(kind.equals("themes") ? 0 : 22, service.manifest(kind).path("items").size());
            var live = action(draft, "publish"); code("CATALOG_PUBLISHED", () -> action(live, "delete"));
            var payload = (ObjectNode) live.payload().deepCopy(); payload.put("name", "待发布修改");
            var edit = tx.execute(s -> service.update("admin", kind, live.id(), new ContentCatalogService.Input(payload, live.revision())));
            assertEquals("draft", edit.status()); assertTrue(edit.available());
            assertTrue(service.manifest(kind).path("items").findValuesAsText("name").contains(live.name()));
            var withdrawn = action(edit, "withdraw"); action(withdrawn, "delete");
            assertTrue(service.list(kind).stream().noneMatch(i -> i.id().equals(draft.id())));
            code("CATALOG_CONFLICT", () -> create(kind, payload));
        }
    }
    @Test void validatesPayloadsAndRejectsIdChangesUnsupportedKindsAndExternalBackgrounds() {
        code("VALIDATION", () -> create("other", theme("example")));
        for (String id : new String[]{"light", "dark", "starry", "sakura", "system"}) {
            code("VALIDATION", () -> create("themes", theme(id)));
            code("VALIDATION", () -> service.update("admin", "themes", id, new ContentCatalogService.Input(theme(id), 0L)));
        }
        assertTrue(service.list("themes").isEmpty());
        code("VALIDATION", () -> create("themes", theme("valid").put("css", "body{}")));
        code("VALIDATION", () -> create("themes", theme("valid").put("background", "https://tracking.invalid/image.png")));
        var badColor = theme("valid"); ((ObjectNode)badColor.path("colors")).put("accent", "red;display:none");
        code("VALIDATION", () -> create("themes", badColor));
        code("VALIDATION", () -> create("personalities", personality("valid").put("temperature", 2.01)));
        code("VALIDATION", () -> create("personalities", personality("valid").put("systemPrompt", " ")));
        code("VALIDATION", () -> create("personalities", personality("valid").put("category", "unknown")));
        var saved = create("personalities", personality("valid"));
        code("VALIDATION", () -> service.update("admin", "personalities", "different", new ContentCatalogService.Input(saved.payload(), 1L)));
    }
    @Test void snapshotsAreDetachedAndDuplicateCreatesCannotReplaceStoredContents() {
        var draft = create("themes", theme("persistent"));
        ((ObjectNode)draft.payload()).put("name", "不应落盘");
        assertEquals("青色主题", service.list("themes").getFirst().name());
        code("CATALOG_CONFLICT", () -> create("themes", theme("persistent").put("name", "覆盖")));
        code("CATALOG_CONFLICT", () -> tx.execute(s -> service.transition("admin", "themes", draft.id(), "publish", null)));
        assertEquals("青色主题", service.list("themes").getFirst().name());
    }
    @Test void concurrentAdministratorsCannotPublishAStaleRevision() throws Exception {
        var draft = create("themes", theme("concurrent"));
        var start = new CountDownLatch(1); var pool = Executors.newFixedThreadPool(2);
        try {
            Callable<String> change = () -> { start.await(); try { action(draft, "publish"); return "ok"; } catch (ApiException failure) { return failure.getCode(); } };
            var first = pool.submit(change); var second = pool.submit(change); start.countDown();
            assertEquals(java.util.Set.of("ok", "CATALOG_CONFLICT"), java.util.Set.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS)));
            assertEquals(2, service.list("themes").getFirst().revision());
        } finally { pool.shutdownNow(); }
    }
}
