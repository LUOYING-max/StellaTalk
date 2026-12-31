package com.stellatalk.backend.agent;

import static org.junit.jupiter.api.Assertions.*;

import com.stellatalk.backend.common.ApiException;
import java.net.InetAddress;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class McpEndpointPolicyTest {
    @ParameterizedTest
    @ValueSource(strings = {"127.0.0.1", "0.0.0.0", "10.1.1.1", "172.16.0.1", "192.168.1.1", "100.64.0.1",
            "169.254.169.254", "198.18.0.1", "224.0.0.1", "::1", "fc00::1", "fe80::1", "2001:db8::1"})
    void rejectsPrivateAndReservedDnsAnswers(String address) {
        McpEndpointPolicy policy = new McpEndpointPolicy("", host -> new InetAddress[] { InetAddress.getByName(address) });
        assertEquals("MCP_ENDPOINT_INVALID", assertThrows(ApiException.class,
                () -> policy.validate("https://tools.example/mcp")).getCode());
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://tools.example/mcp", "file:///tmp/mcp", "https://user:secret@tools.example/mcp",
            "https://tools.example/mcp?token=secret", "https://tools.example/mcp#part", "https://tools.example:0/mcp"})
    void rejectsInsecureOrCredentialBearingUrls(String value) {
        McpEndpointPolicy policy = publicPolicy();
        assertThrows(ApiException.class, () -> policy.validate(value));
    }

    @Test void everyDnsAnswerMustBePublicAndAllowlistIsExact() throws Exception {
        McpEndpointPolicy mixed = new McpEndpointPolicy("", host -> new InetAddress[] {
                InetAddress.getByName("93.184.216.34"), InetAddress.getByName("127.0.0.1") });
        assertThrows(ApiException.class, () -> mixed.validate("https://tools.example/mcp"));
        McpEndpointPolicy configured = new McpEndpointPolicy("internal.example", host -> new InetAddress[] { InetAddress.getByName("10.0.0.1") });
        assertEquals("internal.example", configured.validate("https://internal.example/mcp").getHost());
        assertThrows(ApiException.class, () -> configured.validate("https://sub.internal.example/mcp"));
        assertThrows(ApiException.class, () -> configured.validate("http://internal.example/mcp"));
    }

    @Test void acceptsGlobalEndpointsAndRechecksDnsOnEachRequest() {
        java.util.concurrent.atomic.AtomicInteger calls = new java.util.concurrent.atomic.AtomicInteger();
        McpEndpointPolicy policy = new McpEndpointPolicy("", host -> new InetAddress[] {
                InetAddress.getByName(calls.getAndIncrement() == 0 ? "93.184.216.34" : "127.0.0.1") });
        assertEquals("/tools/mcp", policy.validate("https://tools.example/tools/mcp").getPath());
        assertThrows(ApiException.class, () -> policy.validate("https://tools.example/tools/mcp"));
    }

    private McpEndpointPolicy publicPolicy() {
        return new McpEndpointPolicy("", host -> new InetAddress[] { InetAddress.getByName("93.184.216.34") });
    }
}
