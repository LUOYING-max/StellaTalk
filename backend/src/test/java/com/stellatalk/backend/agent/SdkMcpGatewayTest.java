package com.stellatalk.backend.agent;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.stellatalk.backend.common.ApiException;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Exercises the real official SDK against a small MCP wire fixture, without external services. */
class SdkMcpGatewayTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final List<String> credentials = new CopyOnWriteArrayList<>();
    private final AtomicInteger toolCalls = new AtomicInteger();
    private HttpServer server;
    private URI endpoint;
    private McpEndpointPolicy endpoints;
    private SdkMcpGateway gateway;
    private volatile boolean failCall;
    private volatile boolean hugeResponse;

    @BeforeEach void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0);
        server.createContext("/custom/mcp", this::handle);
        server.start();
        endpoint = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/custom/mcp");
        // Only this test fixture bypasses the production public-HTTPS rule.
        endpoints = mock(McpEndpointPolicy.class);
        when(endpoints.validate(anyString())).thenAnswer(invocation -> URI.create(invocation.getArgument(0)));
        gateway = new SdkMcpGateway(endpoints);
    }

    @AfterEach void stop() { if (server != null) server.stop(0); }

    private void handle(HttpExchange exchange) throws IOException {
        try {
            credentials.add(String.valueOf(exchange.getRequestHeaders().getFirst("Authorization")));
            if (exchange.getRequestMethod().equals("DELETE")) { respond(exchange, 200, Map.of()); return; }
            if (!exchange.getRequestMethod().equals("POST")) { respond(exchange, 405, Map.of()); return; }
            JsonNode request = mapper.readTree(exchange.getRequestBody());
            String method = request.path("method").asText();
            if (!request.has("id")) { exchange.sendResponseHeaders(202, -1); return; }
            Object result;
            if (method.equals("initialize")) {
                result = Map.of("protocolVersion", request.path("params").path("protocolVersion").asText(),
                        "capabilities", Map.of("tools", Map.of()), "serverInfo", Map.of("name", "fixture", "version", "1"));
            } else if (method.equals("tools/list")) {
                boolean last = request.path("params").hasNonNull("cursor");
                Map<String, Object> tool = Map.of("name", last ? "read" : "query", "description", "fixture tool",
                        "inputSchema", Map.of("type", "object", "properties", Map.of()),
                        "annotations", Map.of("readOnlyHint", true, "destructiveHint", false, "openWorldHint", true));
                result = last ? Map.of("tools", List.of(tool)) : Map.of("tools", List.of(tool), "nextCursor", "second");
            } else if (method.equals("tools/call")) {
                toolCalls.incrementAndGet();
                if (failCall) { respond(exchange, 503, Map.of("secret", "private-upstream-content")); return; }
                result = Map.of("content", List.of(Map.of("type", "text", "text", hugeResponse ? "x".repeat(300000) : "answer")),
                        "isError", false, "structuredContent", Map.of("found", 1));
            } else {
                result = Map.of();
            }
            respond(exchange, 200, Map.of("jsonrpc", "2.0", "id", mapper.convertValue(request.get("id"), Object.class), "result", result));
        } finally {
            exchange.close();
        }
    }

    private void respond(HttpExchange exchange, int status, Object value) throws IOException {
        byte[] body = mapper.writeValueAsString(value).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, body.length);
        exchange.getResponseBody().write(body);
    }

    @Test void discoversPaginatedToolsAndPreservesReadOnlyAnnotations() {
        List<McpModels.RemoteTool> tools = gateway.tools(endpoint, "private-token");
        assertEquals(List.of("query", "read"), tools.stream().map(McpModels.RemoteTool::name).toList());
        assertTrue(tools.getFirst().annotations().readOnlyHint());
        assertEquals("object", tools.getFirst().inputSchema().get("type"));
        assertTrue(credentials.stream().allMatch(value -> value.equals("Bearer private-token")));
        verify(endpoints, atLeast(3)).validate(endpoint.toString());
    }

    @Test void callsRealSdkAndReturnsTextAndStructuredResults() {
        McpModels.CallResult result = gateway.call(endpoint, "private-token", "query", Map.of("q", "hello"));
        assertFalse(result.isError());
        assertEquals("text", ((Map<?, ?>) result.content().getFirst()).get("type"));
        assertEquals("answer", ((Map<?, ?>) result.content().getFirst()).get("text"));
        assertTrue(result.content().toString().contains("found"));
        assertEquals(1, toolCalls.get());
    }

    @Test void upstreamFailuresAreSanitizedAndMutationsAreNotRetried() {
        failCall = true;
        ApiException error = assertThrows(ApiException.class, () -> gateway.call(endpoint, "private-token", "query", Map.of()));
        assertEquals("MCP_UNAVAILABLE", error.getCode());
        assertFalse(error.getSafeMessage().contains("private-upstream-content"));
        assertFalse(error.getSafeMessage().contains("private-token"));
        assertEquals(1, toolCalls.get());
    }

    @Test void oversizedResponsesAreRejectedByTheTransport() {
        hugeResponse = true;
        assertThrows(ApiException.class, () -> gateway.call(endpoint, null, "query", Map.of()));
        assertEquals(1, toolCalls.get());
    }
}
