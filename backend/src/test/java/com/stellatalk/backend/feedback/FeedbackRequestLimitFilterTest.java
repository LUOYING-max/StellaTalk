package com.stellatalk.backend.feedback;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class FeedbackRequestLimitFilterTest {
    private final FeedbackRequestLimitFilter filter = new FeedbackRequestLimitFilter(new ObjectMapper());

    @Test void rejectsOversizedDeclaredAndChunkedRequestsBeforeReadingJson() throws Exception {
        for (boolean chunked : new boolean[] {false, true}) {
            var request = new MockHttpServletRequest("POST", "/api/v1/me/feedback/thread/read") {
                @Override public long getContentLengthLong() { return chunked ? -1 : super.getContentLengthLong(); }
            };
            request.setContent(new byte[FeedbackRequestLimitFilter.MAXIMUM_BYTES + 1]);
            var response = new MockHttpServletResponse();
            var called = new AtomicBoolean();
            filter.doFilter(request, response, (req, res) -> called.set(true));
            assertEquals(413, response.getStatus());
            assertFalse(called.get());
            assertTrue(response.getContentAsString().contains("FEEDBACK_TOO_LARGE"));
            assertEquals("no-store", response.getHeader("Cache-Control"));
        }
    }

    @Test void allowsImageSizedMessageBodiesButStillCapsThem() throws Exception {
        var request = new MockHttpServletRequest("POST", "/api/v1/me/feedback") {
            @Override public long getContentLengthLong() { return -1; }
        };
        request.setContent(new byte[FeedbackRequestLimitFilter.MAXIMUM_BYTES + 1]);
        var response = new MockHttpServletResponse();
        var called = new AtomicBoolean();
        filter.doFilter(request, response, (req, res) -> called.set(true));
        assertTrue(called.get());

        var oversized = new MockHttpServletRequest("POST", "/api/v1/me/feedback/thread/messages");
        oversized.setContent(new byte[FeedbackRequestLimitFilter.MAXIMUM_IMAGE_BYTES + 1]);
        var rejected = new MockHttpServletResponse();
        filter.doFilter(oversized, rejected, (req, res) -> fail("oversized body must not reach the controller"));
        assertEquals(413, rejected.getStatus());
    }

    @Test void preservesAllowedBodiesForBothUserAndAdminAndLeavesOtherRoutesAlone() throws Exception {
        for (String path : new String[] {"/api/v1/me/feedback", "/api/v1/admin/feedback/thread/messages"}) {
            var request = new MockHttpServletRequest("POST", path);
            byte[] content = "{\"body\":\"反馈正文\"}".getBytes(StandardCharsets.UTF_8);
            request.setContent(content);
            var response = new MockHttpServletResponse();
            var called = new AtomicBoolean();
            filter.doFilter(request, response, (req, res) -> {
                assertArrayEquals(content, req.getInputStream().readAllBytes());
                called.set(true);
            });
            assertTrue(called.get());
            assertEquals("no-store", response.getHeader("Cache-Control"));
        }
        assertTrue(filter.shouldNotFilter(new MockHttpServletRequest("POST", "/api/v1/me/profile")));
        assertFalse(filter.shouldNotFilter(new MockHttpServletRequest("GET", "/api/v1/me/feedback")));
    }
}
