package com.stellatalk.backend.feedback;

import static com.stellatalk.backend.feedback.FeedbackModels.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.stellatalk.backend.admin.AdminAccessService;
import com.stellatalk.backend.common.ApiException;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

/** Real JDBC and transactions in a fresh in-memory database per test; no external database or server. */
class FeedbackIntegrationTest {
    private static final Instant NOW = Instant.parse("2026-11-14T02:00:00Z");
    private JdbcTemplate jdbc;
    private FeedbackService service;
    private AdminAccessService access;

    @BeforeEach void isolatedSchemaAndTransactionalService() throws Exception {
        var dataSource = new DriverManagerDataSource("jdbc:h2:mem:feedback_" + UUID.randomUUID()
                + ";MODE=MySQL;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=10000", "sa", "");
        jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("CREATE TABLE users (id VARCHAR(36) PRIMARY KEY, username VARCHAR(32) NOT NULL)");
        jdbc.execute("CREATE TABLE user_profiles (user_id VARCHAR(36) PRIMARY KEY, display_name VARCHAR(40))");
        for (String migration : List.of("V14__user_feedback.sql", "V17__feedback_message_attachments.sql")) {
            try (var input = new ClassPathResource("db/migration/" + migration).getInputStream()) {
                // H2 exercises the exact tables, constraints and indexes; only MySQL storage options are omitted.
                String sql = new String(input.readAllBytes(), StandardCharsets.UTF_8)
                        .replace(" ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci", "")
                        .replace(" ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci", "");
                for (String statement : sql.split(";")) if (!statement.isBlank()) jdbc.execute(statement);
            }
        }
        for (String user : List.of("user-a", "user-b", "admin-a", "admin-b"))
            jdbc.update("INSERT INTO users (id, username) VALUES (?, ?)", user, user);
        jdbc.update("INSERT INTO user_profiles (user_id, display_name) VALUES ('user-a', '反馈用户')");
        access = mock(AdminAccessService.class);
        for (String user : List.of("admin-a", "admin-b"))
            when(access.accessFor(user)).thenReturn(new AdminAccessService.Access("admin", "unused", "version"));
        var target = new FeedbackService(jdbc, Clock.fixed(NOW, ZoneOffset.UTC), access);
        var proxy = new ProxyFactory(target);
        proxy.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(dataSource),
                new AnnotationTransactionAttributeSource()));
        service = (FeedbackService) proxy.getProxy();
    }

    @Test void userSubmitsAdminRepliesAndReadCursorPersistsWithoutCrossAccountLeaks() {
        var created = service.create("user-a", request("  使用建议\r\n第二行  "));
        String id = created.thread().id();
        assertEquals("使用建议\n第二行", created.messages().getFirst().body());
        assertEquals("反馈用户", created.thread().displayName());
        assertEquals(1, created.total());
        assertTrue(created.thread().needsReply());
        assertEquals(0, service.list("user-b", 0, 20).total());
        for (Runnable action : List.<Runnable>of(() -> service.get("user-b", id, 0, 50),
                () -> service.message("user-b", id, request("冒充回复")),
                () -> service.read("user-b", id, new ReadRequest(100L))))
            assertEquals(HttpStatus.NOT_FOUND, assertThrows(ApiException.class, action::run).getStatus());
        assertEquals(1, service.adminList("admin-a", 0, 20).total());
        var reply = service.adminMessage("admin-a", id, request("谢谢你的建议"));
        assertEquals("admin", reply.senderRole());
        assertEquals(2, reply.sequence());
        assertEquals(1, service.list("user-a", 0, 20).unreadCount());
        assertEquals(1, service.get("user-a", id, 0, 50).thread().unreadCount());
        // A GET never acknowledges messages.
        assertEquals(1, service.list("user-a", 0, 20).unreadCount());
        service.read("user-a", id, new ReadRequest(2L));
        assertEquals(0, service.list("user-a", 0, 20).unreadCount());
        service.adminMessage("admin-a", id, request("还有一条补充"));
        service.read("user-a", id, new ReadRequest(2L));
        service.read("user-a", id, new ReadRequest(1L));
        assertEquals(1, service.list("user-a", 0, 20).unreadCount());
        service.message("user-a", id, request("收到"));
        assertEquals(1, service.list("user-a", 0, 20).unreadCount());
        service.read("user-a", id, new ReadRequest(Long.MAX_VALUE));
        assertEquals(4L, jdbc.queryForObject("SELECT user_read_sequence FROM feedback_threads WHERE id = ?", Long.class, id));
        assertEquals(0, service.list("user-a", 0, 20).unreadCount());
        assertEquals(0, service.list("user-b", 0, 20).unreadCount());
    }

    @Test void imagesPersistInTheConversationAndAreOnlyReadableByOwnerOrAdministrator() throws Exception {
        String requestId = UUID.randomUUID().toString();
        var created = service.create("user-a",
                new MessageRequest(requestId, "", List.of(new AttachmentRequest(pngDataUrl(4, 4)))));
        var message = created.messages().getFirst();
        assertEquals("", message.body());
        assertEquals(1, message.attachments().size());
        var attachment = message.attachments().getFirst();
        assertEquals("image", attachment.kind());
        assertEquals("image/png", attachment.mimeType());
        assertEquals(4, attachment.width());
        assertEquals(4, attachment.height());
        assertEquals("[图片]", service.list("user-a", 0, 20).items().getFirst().preview());
        var conversation = service.conversation("user-a", 0, 50);
        assertEquals(1, conversation.items().size());
        assertEquals(1, conversation.items().getFirst().attachments().size());
        assertTrue(service.attachment("user-a", attachment.id()).get("dataUrl").startsWith("data:image/png;base64,"));
        assertEquals(HttpStatus.NOT_FOUND,
                assertThrows(ApiException.class, () -> service.attachment("user-b", attachment.id())).getStatus());
        assertTrue(service.adminAttachment("admin-a", attachment.id()).get("dataUrl").startsWith("data:image/png"));
        assertEquals("IDEMPOTENCY_CONFLICT", assertThrows(ApiException.class, () -> service.create("user-a",
                new MessageRequest(requestId, "", List.of(new AttachmentRequest(pngDataUrl(5, 5)))))).getCode());
    }

    @Test void duplicateCreatesAndRepliesReturnOriginalsAndRejectUuidReuseWithDifferentContents() {
        MessageRequest create = request("反馈");
        var first = service.create("user-a", create);
        var retry = service.create("user-a", create);
        assertEquals(first.thread().id(), retry.thread().id());
        assertEquals(1, service.list("user-a", 0, 20).total());
        assertEquals("IDEMPOTENCY_CONFLICT", assertThrows(ApiException.class,
                () -> service.create("user-a", new MessageRequest(create.clientRequestId(), "不同反馈"))).getCode());
        var reply = request("回复");
        String id = first.thread().id();
        var posted = service.message("user-a", id, reply);
        assertEquals(posted, service.message("user-a", id, reply));
        assertEquals("IDEMPOTENCY_CONFLICT", assertThrows(ApiException.class,
                () -> service.message("user-a", id, new MessageRequest(reply.clientRequestId(), "不同回复"))).getCode());
        var other = service.create("user-a", request("其他反馈"));
        assertEquals("IDEMPOTENCY_CONFLICT", assertThrows(ApiException.class,
                () -> service.message("user-a", other.thread().id(), reply)).getCode());
        assertEquals("IDEMPOTENCY_CONFLICT", assertThrows(ApiException.class,
                () -> service.create("user-a", reply)).getCode());
        var adminReply = request("管理员回复");
        assertEquals(service.adminMessage("admin-a", id, adminReply), service.adminMessage("admin-a", id, adminReply));
        assertEquals(3, service.get("user-a", id, 0, 50).total());
    }

    @Test void listAndMessagesAreBoundedPaginatedAndOrdered() {
        String id = service.create("user-a", request("第一条")).thread().id();
        service.message("user-a", id, request("第二条"));
        service.adminMessage("admin-a", id, request("第三条"));
        var first = service.get("user-a", id, 0, 2);
        var second = service.adminGet("admin-a", id, 1, 2);
        assertEquals(3, first.total());
        assertEquals(2, first.totalPages());
        assertEquals(List.of(1L, 2L), first.messages().stream().map(FeedbackMessage::sequence).toList());
        assertEquals(3, second.messages().getFirst().sequence());
        assertEquals(1, second.messages().size());
        assertEquals(0, service.get("user-a", id, 3, 2).messages().size());
        assertEquals(0, service.list("user-a", 1, 20).items().size());
        assertFalse(service.list("user-a", 0, 20).items().getFirst().needsReply());
        assertEquals("第三条", service.list("user-a", 0, 20).items().getFirst().preview());
    }

    @Test void serviceRejectsNonAdministratorsForAllAdministrativeOperations() {
        String id = service.create("user-a", request("反馈")).thread().id();
        for (Runnable action : List.<Runnable>of(() -> service.adminList("user-a", 0, 20),
                () -> service.adminGet("user-a", id, 0, 50),
                () -> service.adminMessage("user-a", id, request("伪造回复"))))
            assertEquals(HttpStatus.FORBIDDEN, assertThrows(ApiException.class, action::run).getStatus());
        assertEquals(1, service.get("user-a", id, 0, 50).total());
    }

    @Test void safeguardsLimitThreadsAndMessagesAndDuplicateRequestsRemainRetryable() {
        var original = request("反馈");
        String id = service.create("user-a", original).thread().id();
        for (int i = 1; i < 10; i++) service.create("user-a", request("反馈" + i));
        assertEquals("FEEDBACK_LIMIT", assertThrows(ApiException.class,
                () -> service.create("user-a", request("第十一条"))).getCode());
        assertEquals(id, service.create("user-a", original).thread().id());
        for (int i = 10; i < 120; i++) service.message("user-a", id, request("补充" + i));
        assertEquals("FEEDBACK_LIMIT", assertThrows(ApiException.class,
                () -> service.message("user-a", id, request("过于频繁"))).getCode());
        // Admins can still answer a user who reached their own hourly limit.
        service.adminMessage("admin-a", id, request("官方回复"));
        jdbc.update("UPDATE feedback_threads SET last_message_sequence = 1000 WHERE id = ?", id);
        assertEquals("FEEDBACK_LIMIT", assertThrows(ApiException.class,
                () -> service.adminMessage("admin-a", id, request("超过单帖上限"))).getCode());
    }

    @Test void fullThreadsRemainReadableAndTheConversationCanContinueInANewBoundedThread() {
        String fullId = service.create("user-a", request("旧会话")).thread().id();
        fillThread(fullId);
        String otherUserThread = service.create("user-b", request("其他账号的会话")).thread().id();
        var full = service.conversation("user-a", 0, 50);
        assertEquals(1000, full.total());
        assertEquals(50, full.items().size());
        assertNull(full.latestThreadId());
        assertEquals(otherUserThread, service.conversation("user-b", 0, 50).latestThreadId());
        assertEquals("FEEDBACK_LIMIT", assertThrows(ApiException.class,
                () -> service.message("user-a", fullId, request("旧线程仍有界"))).getCode());

        var nextRequest = request("续接消息");
        var next = service.create("user-a", nextRequest);
        assertNotEquals(fullId, next.thread().id());
        assertEquals(next.thread().id(), service.create("user-a", nextRequest).thread().id());
        assertEquals(2, service.list("user-a", 0, 20).total());
        assertEquals(1001, service.conversation("user-a", 0, 50).total());
        assertEquals(next.thread().id(), service.conversation("user-a", 0, 50).latestThreadId());
        assertEquals(2, service.message("user-a", next.thread().id(), request("继续交流")).sequence());
        assertEquals(1000, service.get("user-a", fullId, 0, 50).total());
    }

    @Test void theConversationUsesAnExistingWritableThreadEvenWhenAFullThreadWasUpdatedLater() {
        String writableId = service.create("user-a", request("可继续的会话")).thread().id();
        String fullId = service.create("user-a", request("已满的会话")).thread().id();
        fillThread(fullId);
        assertEquals(writableId, service.conversation("user-a", 0, 50).latestThreadId());
    }

    @Test void concurrentRetriesCreateOneThreadAndReplySequencesStayUnique() throws Exception {
        var create = request("并发反馈");
        var creates = new ArrayList<Callable<String>>();
        for (int i = 0; i < 8; i++) creates.add(() -> service.create("user-a", create).thread().id());
        List<String> ids = parallel(creates);
        assertEquals(1, ids.stream().distinct().count());
        String id = ids.getFirst();
        var duplicate = request("重试的官方回复");
        var replies = new ArrayList<Callable<FeedbackMessage>>();
        for (int i = 0; i < 8; i++) replies.add(() -> service.adminMessage("admin-a", id, duplicate));
        assertEquals(1, parallel(replies).stream().map(FeedbackMessage::id).distinct().count());
        var distinct = new ArrayList<Callable<FeedbackMessage>>();
        for (int i = 0; i < 8; i++) {
            String actor = i % 2 == 0 ? "admin-a" : "admin-b";
            distinct.add(() -> service.adminMessage(actor, id, request("独立回复")));
        }
        assertEquals(8, parallel(distinct).stream().map(FeedbackMessage::sequence).distinct().count());
        assertEquals(10, service.get("user-a", id, 0, 50).total());
        assertEquals(9, service.list("user-a", 0, 20).unreadCount());
    }

    private static MessageRequest request(String body) { return new MessageRequest(UUID.randomUUID().toString(), body); }
    private void fillThread(String id) {
        var additions = new ArrayList<Object[]>();
        for (int sequence = 2; sequence <= 1000; sequence++)
            additions.add(new Object[] { UUID.randomUUID().toString(), id, sequence, "admin-a",
                    UUID.randomUUID().toString(), "admin", "历史官方消息", java.sql.Timestamp.from(NOW) });
        jdbc.batchUpdate("""
                INSERT INTO feedback_messages (id, thread_id, sequence_no, actor_id, client_request_id,
                    sender_role, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, additions);
        jdbc.update("UPDATE feedback_threads SET last_message_sequence = 1000, updated_at = ? WHERE id = ?",
                java.sql.Timestamp.from(NOW.plusSeconds(1)), id);
    }
    private static String pngDataUrl(int width, int height) throws Exception {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        var output = new ByteArrayOutputStream();
        javax.imageio.ImageIO.write(image, "png", output);
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(output.toByteArray());
    }
    private static <T> List<T> parallel(List<Callable<T>> calls) throws Exception {
        try (var pool = Executors.newFixedThreadPool(8)) {
            var result = new ArrayList<T>();
            for (var future : pool.invokeAll(calls)) result.add(future.get());
            return result;
        }
    }
}
