package com.stellatalk.backend.agent;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.vault.VaultCipher;
import java.net.InetAddress;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

class McpServiceTest {
    private final McpServerStore store = mock(McpServerStore.class);
    private final McpGateway gateway = mock(McpGateway.class);
    private final Map<String, McpServerStore.Server> rows = new LinkedHashMap<>();
    private final VaultCipher cipher = new VaultCipher(Base64.getEncoder().encodeToString(new byte[32]), new MockEnvironment());
    private McpService service;

    @BeforeEach void setUp() {
        McpEndpointPolicy endpoints = new McpEndpointPolicy("", host -> new InetAddress[] { InetAddress.getByName("93.184.216.34") });
        service = new McpService(store, cipher, endpoints, gateway, new ObjectMapper(), Clock.fixed(Instant.ofEpochMilli(1000), ZoneOffset.UTC));
        when(store.locked(anyString(), any())).thenAnswer(invocation -> ((Supplier<?>) invocation.getArgument(1)).get());
        when(store.list(anyString())).thenAnswer(invocation -> rows.values().stream()
                .filter(row -> row.ownerId().equals(invocation.getArgument(0))).toList());
        when(store.find(anyString(), anyString())).thenAnswer(invocation -> Optional.ofNullable(rows.get(invocation.getArgument(0) + ":" + invocation.getArgument(1))));
        doAnswer(invocation -> {
            McpServerStore.Server row = invocation.getArgument(0);
            rows.put(row.ownerId() + ":" + row.id(), row);
            return null;
        }).when(store).save(any());
    }

    private McpModels.ServerView save(String owner, String id, boolean enabled, String token) {
        return service.save(owner, id, new McpModels.SaveServerRequest("搜索", "https://tools.example/mcp", enabled, token));
    }

    @Test void encryptsTokensAndRetainsOrClearsThemWithoutReturningCredentials() throws Exception {
        var created = save("owner-a", "search", true, "private-bearer-token");
        assertTrue(created.hasToken());
        assertFalse(new ObjectMapper().writeValueAsString(created).contains("private-bearer-token"));
        String ciphertext = rows.get("owner-a:search").tokenCiphertext();
        assertFalse(ciphertext.contains("private-bearer-token"));
        assertEquals("private-bearer-token", cipher.decrypt("owner-a", "agent-mcp-token", "search", 1, ciphertext));
        save("owner-a", "search", true, null);
        assertEquals(ciphertext, rows.get("owner-a:search").tokenCiphertext());
        assertFalse(save("owner-a", "search", false, "").hasToken());
        assertNull(rows.get("owner-a:search").tokenCiphertext());
        assertFalse(new McpModels.SaveServerRequest("name", "url", true, "private-bearer-token").toString().contains("private-bearer-token"));
    }

    @Test void scopesIdenticalServerIdsAndCredentialsToAuthenticatedOwners() {
        save("owner-a", "search", true, "owner-a-token");
        save("owner-b", "search", true, "owner-b-token");
        when(gateway.call(any(), eq("owner-a-token"), eq("query"), any())).thenReturn(new McpModels.CallResult(List.of(Map.of("type", "text", "text", "answer")), false));
        assertEquals(1, service.servers("owner-a").size());
        service.call("owner-a", new McpModels.CallRequest("search", "query", Map.of("q", "weather")));
        verify(gateway).call(any(), eq("owner-a-token"), eq("query"), eq(Map.of("q", "weather")));
        assertEquals("MCP_SERVER_NOT_FOUND", assertThrows(ApiException.class,
                () -> service.call("owner-c", new McpModels.CallRequest("search", "query", Map.of()))).getCode());
        verifyNoMoreInteractions(gateway);
    }

    @Test void discoveryPropagatesAnnotationsAndUnavailableEnabledServersAreErrors() {
        save("owner-a", "search", true, null);
        var hints = new McpModels.ToolAnnotations(true, false, true);
        when(gateway.tools(any(), isNull())).thenReturn(List.of(new McpModels.RemoteTool("query", "搜索", Map.of("type", "object"), hints)));
        var tool = service.tools("owner-a").getFirst();
        assertEquals("search", tool.serverId());
        assertTrue(tool.annotations().readOnlyHint());
        when(gateway.tools(any(), isNull())).thenThrow(McpService.unavailable());
        assertEquals("MCP_UNAVAILABLE", assertThrows(ApiException.class, () -> service.tools("owner-a")).getCode());
    }

    @Test void disabledServersCanBeTestedButCannotExecuteTools() {
        save("owner-a", "search", false, null);
        when(gateway.tools(any(), isNull())).thenReturn(List.of());
        assertTrue(service.tools("owner-a").isEmpty());
        service.test("owner-a", "search");
        assertEquals("MCP_SERVER_DISABLED", assertThrows(ApiException.class,
                () -> service.call("owner-a", new McpModels.CallRequest("search", "query", Map.of()))).getCode());
        verify(gateway, never()).call(any(), any(), any(), any());
    }

    @Test void oversizedArgumentsAreRejectedAndCallsAreNotRetried() {
        save("owner-a", "search", true, null);
        assertEquals("MCP_TOO_LARGE", assertThrows(ApiException.class, () -> service.call("owner-a",
                new McpModels.CallRequest("search", "write", Map.of("value", "x".repeat(65536))))).getCode());
        when(gateway.call(any(), isNull(), eq("write"), any())).thenThrow(McpService.unavailable());
        assertThrows(ApiException.class, () -> service.call("owner-a", new McpModels.CallRequest("search", "write", Map.of())));
        verify(gateway, times(1)).call(any(), isNull(), eq("write"), any());
    }

    @Test void quotaAndValidationPreventUnboundedOrMalformedConnectionCreation() {
        for (int i = 0; i < 12; i++) save("owner-a", "server-" + i, true, null);
        assertEquals("MCP_SERVER_LIMIT", assertThrows(ApiException.class,
                () -> save("owner-a", "overflow", true, null)).getCode());
        assertThrows(ApiException.class, () -> save("owner-a", "../escape", true, null));
        assertThrows(ApiException.class, () -> save("owner-a", "valid", true, "header\r\ninjected"));
        assertEquals(12, rows.size());
    }
}
