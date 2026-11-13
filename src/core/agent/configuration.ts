import type { AgentConfiguration } from "../../data/models";

export const BUILTIN_AGENT_TOOLS = [
  "read_webpage",
  "read_memory",
  "search_chat_history",
  "create_reminder",
  "manage_moments",
] as const;

export function createDefaultAgentConfiguration(): AgentConfiguration {
  return { enabled: true, tools: [...BUILTIN_AGENT_TOOLS], maxToolCalls: 3 };
}

/** Earlier editors wrote false/[] for partners that had never configured tools. */
export function resolveAgentConfiguration(
  value?: AgentConfiguration,
): AgentConfiguration {
  if (
    !value ||
    (!value.enabled && !value.tools.length && !value.explicitlyDisabled)
  )
    return createDefaultAgentConfiguration();
  return { ...value, tools: [...value.tools] };
}
