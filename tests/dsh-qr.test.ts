import { describe, expect, it, vi } from "vitest";
import { parseDshQrPayload } from "../src/core/dsh/qr";

describe("DSH QR payloads", () => {
  it("preserves the direct DSH launch-token flow", () => {
    expect(
      parseDshQrPayload("http://192.168.1.20:3080/?token=fixture-launch"),
    ).toEqual({
      launchUrl: "http://192.168.1.20:3080/?token=fixture-launch",
      baseUrl: "http://192.168.1.20:3080",
      kind: "launch-token",
      hasToken: true,
    });
  });

  it("identifies the plugin's one-time ticket without treating it as a DSH token", () => {
    expect(
      parseDshQrPayload("https://gateway.example/?t=fixture_one-time-ticket"),
    ).toEqual({
      launchUrl: "https://gateway.example/?t=fixture_one-time-ticket",
      baseUrl: "https://gateway.example",
      kind: "gateway-ticket",
      hasToken: false,
    });
  });

  it("keeps a bare address unauthenticated for explicit password entry", () => {
    expect(parseDshQrPayload("  HTTPS://Gateway.Example:443  ")).toEqual({
      launchUrl: "https://gateway.example/",
      baseUrl: "https://gateway.example",
      kind: "address",
      hasToken: false,
    });
  });

  it("accepts reachable LAN and IPv6 origins without changing the endpoint", () => {
    expect(parseDshQrPayload("http://10.0.0.1:64700/?t=fixture").baseUrl).toBe(
      "http://10.0.0.1:64700",
    );
    expect(parseDshQrPayload("http://[fd00::2]:64700/?t=fixture").baseUrl).toBe(
      "http://[fd00::2]:64700",
    );
  });

  it("canonicalizes supported URL encoding without exposing the input in errors", () => {
    expect(
      parseDshQrPayload("https://gateway.example/?token=fixture%2Fencoded%3D"),
    ).toEqual({
      launchUrl: "https://gateway.example/?token=fixture%2Fencoded%3D",
      baseUrl: "https://gateway.example",
      kind: "launch-token",
      hasToken: true,
    });
    const sensitiveInput = "https://gateway.example/?p=fixture-sensitive-value";
    expect(() => parseDshQrPayload(sensitiveInput)).toThrow("二维码不是有效");
    try {
      parseDshQrPayload(sensitiveInput);
    } catch (error) {
      expect((error as Error).message).not.toContain("fixture-sensitive-value");
      expect((error as Error).message).not.toContain("gateway.example");
    }
  });

  it.each([
    "",
    "not a URL",
    '{"url":"https://gateway.example/?t=fixture"}',
    '"https://gateway.example/?t=fixture"',
    "dsh://gateway.example/?t=fixture",
    "javascript:alert(1)",
    "file:///private/file",
    "https:gateway.example/?t=fixture",
    "//gateway.example/?t=fixture",
    "https://user:fixture@gateway.example/?t=fixture",
    "https://gateway.example/other?t=fixture",
    "https://gateway.example/%2f?t=fixture",
    "https://gateway.example/?p=fixture",
    "https://gateway.example/?password=fixture",
    "https://gateway.example/?t=",
    "https://gateway.example/?token=",
    "https://gateway.example/?t=one&t=two",
    "https://gateway.example/?token=one&token=two",
    "https://gateway.example/?token=one&t=two",
    "https://gateway.example/?t=one&extra=two",
    "https://gateway.example/?T=fixture",
    "https://gateway.example/#t=fixture",
    "https://gateway.example/#",
    "https://gateway.example:0/?t=fixture",
    "https://gateway.example:65536/?t=fixture",
    "https://gateway.example/?t=fixture%0d%0a",
    "https://gateway.example/?token=fixture%00",
    "https://gateway.example/?token=fixture%20space",
    "https://gateway.example/?token=fixture!",
    "https://gateway.example/?t=fixture%2Fvalue",
    "https://gate\nway.example/?t=fixture",
    "https://gateway.example/\\?t=fixture",
    "https://gateway.example/?t=fixture\u200b",
  ])("rejects unsupported or ambiguous scanned input: %s", (raw) => {
    expect(() => parseDshQrPayload(raw)).toThrow("二维码不是有效");
  });

  it("bounds QR and encoded request sizes before any connection", () => {
    expect(() => parseDshQrPayload("x".repeat(16385))).toThrow();
    expect(() =>
      parseDshQrPayload(`https://gateway.example/?token=${"a".repeat(8001)}`),
    ).toThrow();
    expect(
      parseDshQrPayload(`https://gateway.example/?token=${"a".repeat(8000)}`)
        .kind,
    ).toBe("launch-token");
    expect(() =>
      parseDshQrPayload(`https://gateway.example/?token=${"星".repeat(1000)}`),
    ).toThrow();
  });

  it("only parses and never consumes a ticket or issues a request", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    try {
      parseDshQrPayload("https://gateway.example/?t=fixture");
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
