package com.stellatalk.backend.agent;

import io.modelcontextprotocol.client.McpClient;
import io.modelcontextprotocol.client.McpSyncClient;
import io.modelcontextprotocol.client.transport.HttpClientStreamableHttpTransport;
import io.modelcontextprotocol.json.McpJsonDefaults;
import io.modelcontextprotocol.json.McpJsonMapper;
import io.modelcontextprotocol.json.TypeRef;
import io.modelcontextprotocol.spec.McpSchema;
import java.io.IOException;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Semaphore;
import java.util.function.Function;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** Official MCP SDK, deliberately limited to remote Streamable HTTP tools. */
@Component
public class SdkMcpGateway implements McpGateway {
    private final McpEndpointPolicy endpoints;
    private final McpJsonMapper json = McpJsonDefaults.getMapper();
    private final Semaphore slots = new Semaphore(8);

    public SdkMcpGateway(McpEndpointPolicy endpoints) { this.endpoints = endpoints; }

    @Override
    public List<McpModels.RemoteTool> tools(URI endpoint, String token) {
        return session(endpoint, token, client -> {
            List<McpModels.RemoteTool> tools = new ArrayList<>();
            Set<String> cursors = new HashSet<>();
            String cursor = null;
            do {
                McpSchema.ListToolsResult page = cursor == null ? client.listTools() : client.listTools(cursor);
                for (McpSchema.Tool tool : page.tools()) {
                    Map<String, Object> schema = json.convertValue(tool.inputSchema(), new TypeRef<Map<String, Object>>() { });
                    McpSchema.ToolAnnotations hints = tool.annotations();
                    tools.add(new McpModels.RemoteTool(tool.name(), tool.description(), schema, hints == null ? null
                            : new McpModels.ToolAnnotations(hints.readOnlyHint(), hints.destructiveHint(), hints.openWorldHint())));
                    if (tools.size() > 64) throw new com.stellatalk.backend.common.ApiException(HttpStatus.BAD_GATEWAY,
                            "MCP_TOOL_LIMIT", "该 MCP 服务提供的工具过多，请在服务端精简工具。");
                }
                cursor = page.nextCursor();
                if (cursor != null && (!cursors.add(cursor) || cursors.size() > 4)) throw McpService.unavailable();
            } while (cursor != null);
            return List.copyOf(tools);
        });
    }

    @Override
    public McpModels.CallResult call(URI endpoint, String token, String tool, Map<String, Object> arguments) {
        return session(endpoint, token, client -> {
            McpSchema.CallToolResult result = client.callTool(new McpSchema.CallToolRequest(tool, arguments));
            List<Object> content = new ArrayList<>();
            if (result.content() != null)
                for (McpSchema.Content part : result.content()) content.add(json.convertValue(part, Object.class));
            if (result.structuredContent() != null) {
                try {
                    content.add(Map.of("type", "text", "text", json.writeValueAsString(result.structuredContent())));
                } catch (IOException exception) {
                    throw McpService.unavailable();
                }
            }
            return new McpModels.CallResult(List.copyOf(content), Boolean.TRUE.equals(result.isError()));
        });
    }

    private <T> T session(URI endpoint, String token, Function<McpSyncClient, T> operation) {
        endpoints.validate(endpoint.toString());
        if (!slots.tryAcquire()) throw new com.stellatalk.backend.common.ApiException(HttpStatus.TOO_MANY_REQUESTS,
                "MCP_BUSY", "工具服务正在处理较多请求，请稍后重试。");
        try {
            String origin = endpoint.getScheme() + "://" + endpoint.getRawAuthority();
            String path = endpoint.getRawPath();
            var transport = HttpClientStreamableHttpTransport.builder(origin)
                    .endpoint(path == null || path.isEmpty() ? "/" : path)
                    .connectTimeout(Duration.ofSeconds(5))
                    .maxResponseSize(262144)
                    .openConnectionOnStartup(false)
                    .resumableStreams(false)
                    .customizeClient(builder -> builder.followRedirects(HttpClient.Redirect.NEVER).proxy(new ProxySelector() {
                        @Override public List<Proxy> select(URI uri) { return List.of(Proxy.NO_PROXY); }
                        @Override public void connectFailed(URI uri, SocketAddress address, IOException exception) { }
                    }))
                    .httpRequestCustomizer((builder, method, target, body, context) -> {
                        endpoints.validate(target.toString());
                        // Keep credentials on the configured origin, including session-close requests.
                        if (!origin.equalsIgnoreCase(target.getScheme() + "://" + target.getRawAuthority()))
                            throw McpService.unavailable();
                        builder.timeout(Duration.ofSeconds(12));
                        if (token != null && !token.isEmpty()) builder.header("Authorization", "Bearer " + token);
                    }).build();
            try (McpSyncClient client = McpClient.sync(transport).initializationTimeout(Duration.ofSeconds(5))
                    .requestTimeout(Duration.ofSeconds(10)).loggingConsumer(message -> { }).build()) {
                client.initialize();
                return operation.apply(client);
            }
        } catch (com.stellatalk.backend.common.ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            // SDK/HTTP exceptions may carry upstream content or Authorization headers.
            throw McpService.unavailable();
        } finally {
            slots.release();
        }
    }
}
