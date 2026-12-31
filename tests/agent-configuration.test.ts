import { describe, expect, it } from "vitest";
import type { AgentConfiguration } from "../src/data/models";
import {
  createDefaultAgentConfiguration,
  resolveAgentConfiguration,
} from "../src/core/agent/configuration";

describe("旧伙伴默认发图能力", () => {
  it.each([
    undefined,
    { enabled: false, tools: [], maxToolCalls: 3 },
    { enabled: true, tools: ["read_memory", "mcp:search"], maxToolCalls: 5 },
    { enabled: true, tools: [], maxToolCalls: 1 },
  ] satisfies (AgentConfiguration | undefined)[])(
    "旧配置 %j 默认包含发图，保留原有选择且不修改输入",
    (configuration) => {
      const original = structuredClone(configuration);
      const resolved = resolveAgentConfiguration(configuration);
      expect(resolved.enabled).toBe(true);
      expect(resolved.tools).toContain("send_media");
      if (configuration?.enabled) {
        expect(resolved.tools).toEqual([...configuration.tools, "send_media"]);
        expect(resolved.maxToolCalls).toBe(configuration.maxToolCalls);
      }
      expect(configuration).toEqual(original);
      expect(resolveAgentConfiguration(resolved)).toEqual(resolved);
    },
  );

  it("不会重新开启用户明确关闭的能力", () => {
    const disabled: AgentConfiguration = {
      enabled: false,
      explicitlyDisabled: true,
      tools: ["read_memory"],
      maxToolCalls: 4,
    };
    expect(resolveAgentConfiguration(disabled)).toEqual(disabled);
    expect(resolveAgentConfiguration(disabled).tools).not.toBe(disabled.tools);
  });

  it("发图明确关闭后反复解析、重开整体能力仍保持关闭", () => {
    const configuration: AgentConfiguration = {
      ...createDefaultAgentConfiguration(),
      mediaExplicitlyDisabled: true,
    };
    const resolved = resolveAgentConfiguration(configuration);
    expect(resolved.tools).not.toContain("send_media");
    expect(resolved.tools).toEqual(
      configuration.tools.filter((id) => id !== "send_media"),
    );
    expect(resolveAgentConfiguration(resolved)).toEqual(resolved);
    expect(
      resolveAgentConfiguration({ ...resolved, enabled: false, tools: [] })
        .tools,
    ).not.toContain("send_media");
  });

  it("已有发图能力不重复添加，明确恢复后可继续使用", () => {
    const configuration = createDefaultAgentConfiguration();
    expect(resolveAgentConfiguration(configuration).tools).toEqual(
      configuration.tools,
    );
    expect(
      resolveAgentConfiguration({
        ...configuration,
        mediaExplicitlyDisabled: false,
        tools: ["read_memory"],
      }).tools,
    ).toEqual(["read_memory", "send_media"]);
  });
});
