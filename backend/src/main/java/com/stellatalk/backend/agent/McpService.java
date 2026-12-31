package com.stellatalk.backend.agent;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.stellatalk.backend.common.ApiException;
import com.stellatalk.backend.vault.VaultCipher;
import java.net.URI;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
public class McpService {
    private static final int MAX_SERVERS = 12;
    private final McpServerStore store;
    private final VaultCipher cipher;
    private final McpEndpointPolicy endpoints;
    private final McpGateway gateway;
    private final ObjectMapper mapper;
    private final Clock clock;

    public McpService(McpServerStore store, VaultCipher cipher, McpEndpointPolicy endpoints,
            McpGateway gateway, ObjectMapper mapper, Clock clock) {
        this.store = store;
        this.cipher = cipher;
        this.endpoints = endpoints;
        this.gateway = gateway;
        this.mapper = mapper;
        this.clock = clock;

    }

    public List<McpModels.ServerView> servers(String owner) {
        return store.list(owner).stream().map(McpServerStore.Server::view).toList();
    }

    public McpModels.ServerView save(String owner, String id, McpModels.SaveServerRequest request) {
        validateId(id);
        if (request == null || request.name() == null || request.name().trim().isEmpty()
                || request.name().trim().length() > 100 || request.enabled() == null) throw invalid();
        String name = request.name().trim();
        if (name.codePoints().anyMatch(Character::isISOControl)) throw invalid();
        String endpoint = endpoints.validate(request.url()).toASCIIString();
        String token = request.token();
        if (token != null && (token.length() > 16384 || token.codePoints().anyMatch(Character::isISOControl))) throw invalid();
        return store.locked(owner, () -> {
            McpServerStore.Server previous = store.find(owner, id).orElse(null);
            if (previous == null && store.list(owner).size() >= MAX_SERVERS)
                throw new ApiException(HttpStatus.CONFLICT, "MCP_SERVER_LIMIT", "最多可保存 12 个 MCP 连接。");
            long now = clock.millis();
            String encrypted = token == null ? previous == null ? null : previous.tokenCiphertext()
                    : token.isEmpty() ? null : cipher.encrypt(owner, "agent-mcp-token", id, 1, token);
            McpServerStore.Server next = new McpServerStore.Server(owner, id, name, endpoint, request.enabled(),
                    encrypted, previous == null ? now : previous.createdAt(), now);
            store.save(next);
            return next.view();
        });
    }

    public void delete(String owner, String id) {
        validateId(id);
        store.delete(owner, id);
    }

    public List<McpModels.ToolDescriptor> test(String owner, String id) {
        return discover(find(owner, id));
    }

    public List<McpModels.ToolDescriptor> tools(String owner) {
        List<McpModels.ToolDescriptor> tools = new ArrayList<>();
        for (McpServerStore.Server server : store.list(owner)) {
            if (server.enabled()) tools.addAll(discover(server));
            if (tools.size() > 128) throw new ApiException(HttpStatus.BAD_GATEWAY, "MCP_TOOL_LIMIT", "启用的工具过多，请减少 MCP 连接或在服务端精简工具。");
        }
        return List.copyOf(tools);
    }

    public McpModels.CallResult call(String owner, McpModels.CallRequest request) {
        if (request == null || request.toolName() == null || request.toolName().isBlank()
                || request.toolName().length() > 200 || request.toolName().codePoints().anyMatch(Character::isISOControl)
                || request.arguments() == null) throw invalid();
        checkSize(request.arguments(), 65536);
        McpServerStore.Server server = find(owner, request.serverId());
        if (!server.enabled()) throw new ApiException(HttpStatus.CONFLICT, "MCP_SERVER_DISABLED", "此 MCP 连接已关闭，请开启后再试。");
        URI endpoint = endpoints.validate(server.url());
        // A failed or timed-out write has an unknown outcome: deliberately no retry here.
        McpModels.CallResult result = gateway.call(endpoint, token(server), request.toolName(), request.arguments());
        checkSize(result, 131072);
        return result;
    }

    private List<McpModels.ToolDescriptor> discover(McpServerStore.Server server) {
        URI endpoint = endpoints.validate(server.url());
        List<McpModels.RemoteTool> remote = gateway.tools(endpoint, token(server));
        if (remote.size() > 64) throw new ApiException(HttpStatus.BAD_GATEWAY, "MCP_TOOL_LIMIT", "该 MCP 服务提供的工具过多，请在服务端精简工具。");
        List<McpModels.ToolDescriptor> result = new ArrayList<>();
        for (McpModels.RemoteTool tool : remote) {
            if (tool.name() == null || tool.name().isBlank() || tool.name().length() > 200
                    || tool.name().codePoints().anyMatch(Character::isISOControl) || tool.inputSchema() == null)
                throw unavailable();
            checkSize(tool.inputSchema(), 65536);
            String description = tool.description() == null ? "" : tool.description();
            if (description.length() > 4096) description = description.substring(0, 4096);
            result.add(new McpModels.ToolDescriptor(server.id(), server.name(), tool.name(), description,
                    tool.inputSchema(), tool.annotations()));
        }
        checkSize(result, 262144);
        return List.copyOf(result);
    }

    private String token(McpServerStore.Server server) {
        return server.tokenCiphertext() == null ? null
                : cipher.decrypt(server.ownerId(), "agent-mcp-token", server.id(), 1, server.tokenCiphertext());
    }

    private McpServerStore.Server find(String owner, String id) {
        validateId(id);
        return store.find(owner, id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "MCP_SERVER_NOT_FOUND", "MCP 连接不存在，请重新选择。"));
    }

    private void checkSize(Object value, int limit) {
        try {
            if (mapper.writeValueAsBytes(value).length > limit)
                throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "MCP_TOO_LARGE", "MCP 请求或结果过大，请缩小查询范围。");
        } catch (JsonProcessingException exception) {
            throw invalid();
        }
    }

    private void validateId(String id) {
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,100}")) throw invalid();
    }

    static ApiException unavailable() {
        return new ApiException(HttpStatus.BAD_GATEWAY, "MCP_UNAVAILABLE", "MCP 服务暂不可用，请检查连接地址、凭据和网络后重试。");
    }

    private ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "MCP_VALIDATION", "MCP 连接或工具参数无效，请检查后重试。");
    }
}
