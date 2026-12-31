import { describe, expect, it } from "vitest";
import { resolveBuiltinMediaRoot } from "../src/core/media/builtin-origin";

describe("共享素材服务地址", () => {
  it("网页和原生端默认跟随显式配置的 API 域名", () => {
    expect(resolveBuiltinMediaRoot(undefined, "https://api.example.com/api/v1"))
      .toBe("https://api.example.com");
    expect(resolveBuiltinMediaRoot(undefined, "http://127.0.0.1:8080/api/v1"))
      .toBe("http://127.0.0.1:8080");
  });

  it("独立素材地址覆盖 API，保留反向代理路径前缀", () => {
    expect(resolveBuiltinMediaRoot("https://media.example.com/assets/", "https://api.example.com/api/v1"))
      .toBe("https://media.example.com/assets");
  });

  it("没有后端配置或显式留空时使用同源内置目录", () => {
    expect(resolveBuiltinMediaRoot()).toBe("");
    expect(resolveBuiltinMediaRoot("", "https://api.example.com/api/v1"))
      .toBe("");
  });

  it("拒绝凭据、查询参数、片段与非 HTTP 协议", () => {
    for (const value of [
      "/relative",
      "https://user:secret@example.com",
      "https://media.example.com?token=secret",
      "https://media.example.com#fragment",
      "file:///private",
      "javascript:alert(1)",
    ]) {
      expect(() => resolveBuiltinMediaRoot(value)).toThrow("素材服务地址配置无效");
    }
  });
});
