import type { AgentConfiguration } from "../../data/models";

export const BUILTIN_AGENT_TOOLS = [
  "read_webpage",
  "read_memory",
  "search_chat_history",
  "create_reminder",
  "manage_moments",
  "send_media",
] as const;

export function createDefaultAgentConfiguration(): AgentConfiguration {
  return { enabled: true, tools: [...BUILTIN_AGENT_TOOLS], maxToolCalls: 3 };
}

/** Earlier editors wrote false/[] for partners that had never configured tools. */
export function resolveAgentConfiguration(
  value?: AgentConfiguration,
): AgentConfiguration {
  if (!value) return createDefaultAgentConfiguration();
  const configuration =
    !value.enabled && !value.tools.length && !value.explicitlyDisabled
      ? {
          ...createDefaultAgentConfiguration(),
          ...(value.mediaExplicitlyDisabled !== undefined
            ? { mediaExplicitlyDisabled: value.mediaExplicitlyDisabled }
            : {}),
        }
      : value;
  const tools = configuration.mediaExplicitlyDisabled
    ? configuration.tools.filter((tool) => tool !== "send_media")
    : [...configuration.tools];
  // Saved tool lists predate send_media. Keep other permissions and limits intact.
  if (
    configuration.enabled &&
    !configuration.mediaExplicitlyDisabled &&
    !tools.includes("send_media")
  )
    tools.push("send_media");
  return { ...configuration, tools };
}
