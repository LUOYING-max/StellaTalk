import { describe, expect, it } from "vitest";
import { MCP_CATALOG } from "../src/core/agent/mcp-catalog";
import {
  MAX_MCP_IMPORT_BYTES,
  MAX_MCP_IMPORT_ENTRIES,
  MAX_MCP_SERVERS,
  parseMcpImport,
} from "../src/core/agent/mcp-import";

const endpoint = "https://example.com/mcp";
function parse(value: unknown) {
  return parseMcpImport(JSON.stringify(value));
}
function service(overrides: Record<string, unknown> = {}) {
  return { name: "网页工具", url: endpoint, ...overrides };
}

describe("MCP 商店与配置导入", () => {
  it("目录仅提供可由现有后端接入的远程 HTTPS 地址，需凭据项有明确凭据名称", () => {
    const result = parse(MCP_CATALOG.map(({ name, url }) => ({ name, url })));
    expect(result.warnings).toEqual([]);
    expect(result.entries).toHaveLength(MCP_CATALOG.length);
    expect(new Set(MCP_CATALOG.map(({ id }) => id)).size).toBe(
      MCP_CATALOG.length,
    );
    for (const item of MCP_CATALOG) {
      expect(new URL(item.website).protocol).toBe("https:");
      if (item.needsToken) expect(item.tokenLabel?.trim()).toBeTruthy();
    }
  });

  it("读取本应用单个对象和数组，并保留停用选择与原始Token", () => {
    expect(
      parse(service({ enabled: false, token: " sample-secret " })),
    ).toEqual({
      entries: [
        {
          name: "网页工具",
          url: endpoint,
          enabled: false,
          token: "sample-secret",
        },
      ],
      warnings: [],
    });
    expect(
      parse([
        service(),
        service({ name: "第二项", url: "https://example.org/mcp" }),
      ]).entries,
    ).toHaveLength(2);
  });

  it("读取带 BOM 的 mcpServers 配置，把 Bearer 头转成独立凭据", () => {
    const result = parseMcpImport(
      "\uFEFF" +
        JSON.stringify({
          mcpServers: {
            搜索: {
              type: "http",
              url: endpoint,
              headers: { authorization: "bearer secret-value" },
            },
            文档: {
              type: "streamable-http",
              url: "https://example.org/mcp",
              disabled: true,
            },
          },
        }),
    );
    expect(result).toEqual({
      entries: [
        { name: "搜索", url: endpoint, enabled: true, token: "secret-value" },
        { name: "文档", url: "https://example.org/mcp", enabled: false },
      ],
      warnings: [],
    });
  });

  it("JSON 导入只解析数据，stdio和旧SSE会说明原因且不影响其余有效项", () => {
    const result = parse({
      mcpServers: {
        local: {
          command: "npx",
          args: ["some-server"],
          env: { API_KEY: "private-key" },
        },
        old: { type: "sse", url: endpoint },
        usable: { type: "http", url: "https://example.org/mcp" },
      },
    });
    expect(result.entries).toEqual([
      { name: "usable", url: "https://example.org/mcp", enabled: true },
    ]);
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings[0]).toContain("stdio");
    expect(result.warnings[1]).toContain("SSE");
    expect(result.warnings.join()).not.toContain("private-key");
  });

  it.each([
    { headers: { "X-API-Key": "never-show-me" } },
    {
      headers: {
        Authorization: "Bearer never-show-me",
        "Content-Type": "application/json",
      },
    },
    { headers: { Authorization: "Basic never-show-me" } },
    {
      headers: {
        Authorization: "Bearer never-show-me",
        authorization: "Bearer other",
      },
    },
    { headers: ["never-show-me"] },
    { auth: { type: "oauth", clientSecret: "never-show-me" } },
  ])("无法转接的认证或自定义请求头不会被静默丢弃：%j", (configuration) => {
    const result = parse(service(configuration));
    expect(result.entries).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).not.toContain("never-show-me");
  });

  it("顶层 OAuth 配置不会降级为免 Token 服务，警告不回显私密配置", () => {
    const result = parse([
      ...["auth", "oauth", "oauthClientMetadata"].map((field) =>
        service({
          name: "private-imported-name",
          [field]: {
            type: "oauth",
            clientSecret: "private-oauth-secret",
            redirectUri: "https://example.com/private-callback",
          },
        }),
      ),
      service({ name: "可用服务", url: "https://example.org/mcp" }),
    ]);
    expect(result.entries).toEqual([
      { name: "可用服务", url: "https://example.org/mcp", enabled: true },
    ]);
    expect(result.warnings).toHaveLength(3);
    for (const warning of result.warnings) {
      expect(warning).toContain("OAuth");
      expect(warning).toContain("已跳过");
      expect(warning).not.toContain("private-");
      expect(warning).not.toContain("https://");
    }
  });

  it.each([
    "http://example.com/mcp",
    "https://user:secret@example.com/mcp",
    "https://example.com/mcp?token=private-value",
    "https://example.com/mcp?",
    "https://example.com/mcp#secret",
    "https://example.com/mcp#",
    "file:///C:/mcp/server.js",
    "https://localhost/mcp",
    "https://api.localhost/mcp",
    "https://192.168.1.2/mcp",
    "https://127.1/mcp",
    "https://0x7f000001/mcp",
    "https://[::1]/mcp",
    "https://10.0.0.1/mcp",
    "https://example.com:0/mcp",
    "https://exam\nple.com/mcp",
  ])("拒绝不兼容或不安全的地址而不在错误中回显地址：%s", (url) => {
    const result = parse(service({ url }));
    expect(result.entries).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).not.toContain(url);
    expect(result.warnings[0]).not.toContain("private-value");
  });

  it("同批次地址规范化后去重", () => {
    const result = parse([
      service({ url: "https://EXAMPLE.com:443/mcp" }),
      service({ name: "重复", url: endpoint }),
    ]);
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]!.url).toBe(endpoint);
    expect(result.warnings[0]).toContain("重复");
  });

  it("凭据冲突、未填写变量和控制字符均会明确跳过", () => {
    for (const configuration of [
      { token: "one", headers: { Authorization: "Bearer two" } },
      { token: "${MCP_SECRET}" },
      { token: "{{MCP_SECRET}}" },
      { headers: { Authorization: "Bearer ${MCP_SECRET}" } },
      { token: "secret\r\nInjected: true" },
      { headers: { Authorization: "Bearer secret\r\nInjected: true" } },
      { enabled: "false" },
      { enabled: true, disabled: true },
    ]) {
      const result = parse(service(configuration));
      expect(result.entries).toEqual([]);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).not.toContain("MCP_SECRET");
      expect(result.warnings[0]).not.toContain("Injected");
    }
  });

  it("同一Bearer凭据的两种写法可以共存，空请求头不改变配置", () => {
    expect(
      parse(
        service({ token: "same", headers: { Authorization: "Bearer same" } }),
      ).entries[0]!.token,
    ).toBe("same");
    expect(parse(service({ headers: {} })).entries[0]!.token).toBeUndefined();
  });

  it("尊重服务端字段上限且不截断名称、地址或凭据", () => {
    expect(
      parse(service({ name: "名".repeat(100), token: "x".repeat(16384) }))
        .entries,
    ).toHaveLength(1);
    for (const configuration of [
      { name: "名".repeat(101) },
      { url: "https://example.com/" + "x".repeat(2048) },
      { token: "x".repeat(16385) },
    ])
      expect(parse(service(configuration)).entries).toEqual([]);
  });

  it("候选预览上限20，账号保存上限12；页面可按空余槽位选择导入", () => {
    const entries = Array.from({ length: MAX_MCP_IMPORT_ENTRIES }, (_, index) =>
      service({
        name: `服务${index}`,
        url: `https://example.com/mcp/${index}`,
      }),
    );
    expect(parse(entries).entries).toHaveLength(20);
    expect(MAX_MCP_SERVERS).toBe(12);
    expect(() => parse([...entries, service()])).toThrow("20");
  });

  it("按UTF-8字节限制1MB，拒绝空配置、非法JSON及未识别格式", () => {
    expect(MAX_MCP_IMPORT_BYTES).toBe(1024 * 1024);
    expect(() => parse(service({ name: "字".repeat(400_000) }))).toThrow(
      "1 MB",
    );
    for (const text of [
      "",
      '{"token":"private-secret"',
      "null",
      "{}",
      "[]",
      '{"mcpServers":[]}',
    ]) {
      let error = "";
      try {
        parseMcpImport(text);
      } catch (cause) {
        error = String(cause);
      }
      expect(error).toBeTruthy();
      expect(error).not.toContain("private-secret");
    }
  });

  it("畸形字段不会调用输入对象的toString或抛出带原始内容的错误", () => {
    const result = parse({
      mcpServers: {
        invalid: { url: endpoint, type: { toString: "private-secret" } },
        primitive: "private-secret",
      },
    });
    expect(result.entries).toEqual([]);
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings.join()).not.toContain("private-secret");
  });
});
