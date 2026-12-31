package com.stellatalk.backend.agent;

import java.net.URI;
import java.util.List;
import java.util.Map;

/** An execution opens one SDK session. Mutating calls are never automatically replayed. */
public interface McpGateway {
    List<McpModels.RemoteTool> tools(URI endpoint, String token);
    McpModels.CallResult call(URI endpoint, String token, String tool, Map<String, Object> arguments);
}
