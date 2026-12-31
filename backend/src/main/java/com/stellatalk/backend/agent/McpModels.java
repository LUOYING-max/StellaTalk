package com.stellatalk.backend.agent;

import java.util.List;
import java.util.Map;

public final class McpModels {
    private McpModels() { }

    public record ServerView(String id, String name, String url, boolean enabled, boolean hasToken,
            long createdAt, long updatedAt) { }
    public record SaveServerRequest(String name, String url, Boolean enabled, String token) {
        @Override public String toString() { return "SaveServerRequest[credentials=redacted]"; }
    }
    public record ToolAnnotations(Boolean readOnlyHint, Boolean destructiveHint, Boolean openWorldHint) { }
    public record ToolDescriptor(String serverId, String serverName, String name, String description,
            Map<String, Object> inputSchema, ToolAnnotations annotations) { }
    public record CallRequest(String serverId, String toolName, Map<String, Object> arguments) { }
    public record CallResult(List<Object> content, boolean isError) { }
    public record RemoteTool(String name, String description, Map<String, Object> inputSchema,
            ToolAnnotations annotations) { }
}
