package com.stellatalk.backend.feedback;

import static com.stellatalk.backend.feedback.FeedbackModels.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.stellatalk.backend.admin.AdminAccessService;
import com.stellatalk.backend.common.ApiException;
import java.time.Clock;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;

class FeedbackValidationTest {
    private static final String ID = UUID.randomUUID().toString();

    @Test void textIsRequiredBoundedAndRemainsPlainText() {
        for (MessageRequest request : Arrays.asList(null, new MessageRequest(null, "正文"),
                new MessageRequest("bad-id", "正文"), new MessageRequest(ID, null), new MessageRequest(ID, " \n\t "),
                new MessageRequest(ID, "长".repeat(4001)), new MessageRequest(ID, "正\u0000文")))
            assertEquals(HttpStatus.BAD_REQUEST, assertThrows(ApiException.class, () -> FeedbackService.validate(request)).getStatus());
        var result = FeedbackService.validate(new MessageRequest(ID.toUpperCase(), " <script>alert(1)</script>\r\n第二行\r第三行 "));
        assertEquals("<script>alert(1)</script>\n第二行\n第三行", result.body());
        assertEquals(ID, result.clientRequestId());
        assertEquals(4000, FeedbackService.validate(new MessageRequest(ID, "🌸".repeat(4000))).body().codePointCount(0, 8000));
    }

    @Test void invalidPaginationIdsAndReadCursorsDoNotTouchTheDatabase() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        var service = new FeedbackService(jdbc, Clock.systemUTC(), mock(AdminAccessService.class));
        for (int[] values : new int[][] {{-1,20},{100001,20},{0,0},{0,101}}) {
            assertThrows(ApiException.class, () -> service.list("user", values[0], values[1]));
            assertThrows(ApiException.class, () -> service.get("user", ID, values[0], values[1]));
        }
        for (String id : List.of("missing", "' OR 1=1", "../user", ""))
            assertEquals(HttpStatus.NOT_FOUND, assertThrows(ApiException.class, () -> service.get("user", id, 0, 50)).getStatus());
        for (ReadRequest request : Arrays.asList(null, new ReadRequest(null), new ReadRequest(-1L)))
            assertThrows(ApiException.class, () -> service.read("user", ID, request));
        verifyNoInteractions(jdbc);
    }

    @Test void nullAttachmentEntriesAreValidationErrors() {
        var request = new MessageRequest(ID, "图片反馈", Arrays.asList((AttachmentRequest) null));
        var failure = assertThrows(ApiException.class, () -> FeedbackService.validate(request));
        assertEquals(HttpStatus.BAD_REQUEST, failure.getStatus());
        assertEquals("VALIDATION", failure.getCode());
    }
}
