package com.stellatalk.backend.vault;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class VaultRequestLimitFilterTest {
    @Test void chunkedBodiesCannotBypassLimitByOmittingContentLength() throws Exception {
        VaultRequestLimitFilter filter = new VaultRequestLimitFilter(1024, new ObjectMapper());
        MockHttpServletRequest request = new MockHttpServletRequest("PUT", "/api/v1/me/vault/persona/id") {
            @Override public long getContentLengthLong() { return -1; }
        };
        request.setContent(new byte[1025]);
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicBoolean called = new AtomicBoolean();
        filter.doFilter(request, response, (req, res) -> called.set(true));
        assertEquals(413, response.getStatus());
        assertFalse(called.get());
        assertEquals("no-store", response.getHeader("Cache-Control"));
    }

    @Test void boundedBodiesRemainReadableByJackson() throws Exception {
        VaultRequestLimitFilter filter = new VaultRequestLimitFilter(1024, new ObjectMapper());
        MockHttpServletRequest request = new MockHttpServletRequest("PUT", "/api/v1/me/vault/persona/id");
        request.setContent("{\"version\":0,\"data\":{}}".getBytes());
        filter.doFilter(request, new MockHttpServletResponse(), (req, res) ->
                assertEquals(0, new ObjectMapper().readTree(req.getInputStream()).get("version").intValue()));
    }

    @Test void onlyPersonaUploadsReceiveTheLargerBoundedMediaBudget() throws Exception {
        VaultRequestLimitFilter filter = new VaultRequestLimitFilter(VaultRequestLimitFilter.MAX_PERSONA_REQUEST_BYTES, new ObjectMapper());
        byte[] body = new byte[4 * 1024 * 1024 + 1];
        MockHttpServletRequest persona = new MockHttpServletRequest("PUT", "/api/v1/me/vault/persona/id");
        persona.setContent(body);
        AtomicBoolean called = new AtomicBoolean();
        filter.doFilter(persona, new MockHttpServletResponse(), (req, res) -> {
            assertEquals(body.length, req.getInputStream().readAllBytes().length);
            called.set(true);
        });
        assertTrue(called.get());
        MockHttpServletRequest connection = new MockHttpServletRequest("PUT", "/api/v1/me/vault/connection/id");
        connection.setContent(body);
        MockHttpServletResponse response = new MockHttpServletResponse();
        filter.doFilter(connection, response, (req, res) -> fail("Connection request limit must remain at two MiB"));
        assertEquals(413, response.getStatus());
    }

    @Test void personaBudgetCannotBeConfiguredAboveFortyMiB() throws Exception {
        VaultRequestLimitFilter filter = new VaultRequestLimitFilter(Integer.MAX_VALUE, new ObjectMapper());
        MockHttpServletRequest request = new MockHttpServletRequest("PUT", "/api/v1/me/vault/persona/id") {
            @Override public long getContentLengthLong() { return (long) VaultRequestLimitFilter.MAX_PERSONA_REQUEST_BYTES + 1; }
        };
        MockHttpServletResponse response = new MockHttpServletResponse();
        filter.doFilter(request, response, (req, res) -> fail("Oversized persona was not rejected"));
        assertEquals(413, response.getStatus());
    }
}
