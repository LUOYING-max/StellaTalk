import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  db,
  deactivateAccountDatabase,
} from "../src/data/db";
import {
  dshHostCookie,
  forgetDshHost,
  listDshHosts,
  loginDshHost,
  normalizeDshHostHeader,
  parseDshLaunchUrl,
} from "../src/core/dsh/hosts";
import type { DshTransport } from "../src/core/dsh/transport";

const launchUrl = "http://192.168.1.10:3080/?token=private-launch-token";
const cookie = "dsh-auth-fixture=v1.private-cookie";
function transport(request?: DshTransport["request"]): DshTransport {
  return {
    request:
      request ??
      vi.fn(async () => ({
        status: 303,
        body: "",
        setCookies: [`${cookie}; Path=/; HttpOnly; SameSite=Strict`],
      })),
    openSocket: vi.fn(),
    sendSocket: vi.fn(),
    closeSocket: vi.fn(),
    addListener: vi.fn(),
  };
}

beforeEach(async () => {
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: webcrypto,
  });
  await activateAccountDatabase("dsh-host-fixture");
  await db.settings.clear();
  await db.credentials.clear();
});
afterEach(() => {
  deactivateAccountDatabase();
});

describe("DSH host authentication and local account storage", () => {
  it("uses only the launch login route and stores an encrypted endpoint-bound cookie", async () => {
    const native = transport();
    const host = await loginDshHost({ name: "我的电脑", launchUrl }, native);
    expect(native.request).toHaveBeenCalledWith({
      baseUrl: "http://192.168.1.10:3080",
      hostHeader: undefined,
      method: "GET",
      path: "/?token=private-launch-token",
    });
    expect(host.baseUrl).toBe("http://192.168.1.10:3080");
    const metadata = await listDshHosts();
    const settings = JSON.stringify(
      (await db.settings.get("dsh:hosts:v1"))?.value,
    );
    expect(settings).not.toContain("token");
    expect(settings).not.toContain(cookie);
    const encrypted = await db.credentials.toArray();
    expect(encrypted).toHaveLength(1);
    expect(encrypted[0]?.algorithmVersion).toBe(2);
    expect(JSON.stringify(encrypted)).not.toContain(cookie);
    expect(await dshHostCookie(metadata[0]!)).toBe(cookie);
    await expect(
      dshHostCookie({ ...host, baseUrl: "http://192.168.1.11:3080" }),
    ).rejects.toThrow("地址已变化");
    await forgetDshHost(host);
    expect(await listDshHosts()).toEqual([]);
    expect(await db.credentials.count()).toBe(0);
  });

  it("isolates saved hosts and cookies between local accounts", async () => {
    const host = await loginDshHost(
      { name: "账号一的电脑", launchUrl },
      transport(),
    );
    await activateAccountDatabase("dsh-second-account");
    await db.settings.clear();
    await db.credentials.clear();
    expect(await listDshHosts()).toEqual([]);
    await expect(dshHostCookie(host)).rejects.toThrow("登录凭据不可用");
    await activateAccountDatabase("dsh-host-fixture");
    expect((await listDshHosts())[0]?.name).toBe("账号一的电脑");
    expect(await dshHostCookie(host)).toBe(cookie);
  });

  it("discards an in-flight login response after an account switch", async () => {
    let resolve!: (value: {
      status: number;
      body: string;
      setCookies: string[];
    }) => void;
    const request = vi.fn(
      () =>
        new Promise<{ status: number; body: string; setCookies: string[] }>(
          (done) => {
            resolve = done;
          },
        ),
    );
    const operation = loginDshHost(
      { name: "延迟主机", launchUrl },
      transport(request),
    );
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    await activateAccountDatabase("dsh-switched-account");
    await db.settings.clear();
    await db.credentials.clear();
    resolve({ status: 303, body: "", setCookies: [cookie] });
    await expect(operation).rejects.toThrow("账号已切换");
    expect(await listDshHosts()).toEqual([]);
    expect(await db.credentials.count()).toBe(0);
  });

  it.each([
    "https://user:password@host/?token=secret",
    "https://host/path?token=secret",
    "https://host/?token=one&token=two",
    "https://host/?token=one&extra=value",
    "file:///etc/passwd",
    "https://host/#token=secret",
  ])(
    "rejects unsupported launch URLs without sending a network request: %s",
    (value) => {
      expect(() => parseDshLaunchUrl(value)).toThrow();
    },
  );

  it("does not retain a rejected login or accept injected Host headers", async () => {
    await expect(
      loginDshHost(
        { name: "电脑", launchUrl },
        transport(
          vi.fn(async () => ({
            status: 401,
            body: "private-token",
            setCookies: [],
          })),
        ),
      ),
    ).rejects.toThrow("已失效");
    expect(await listDshHosts()).toEqual([]);
    expect(() =>
      normalizeDshHostHeader("localhost:3080\r\nCookie: private"),
    ).toThrow();
    expect(() => normalizeDshHostHeader("user@host:3080")).toThrow();
    expect(normalizeDshHostHeader("127.0.0.1:3080")).toBe("127.0.0.1:3080");
  });
});
