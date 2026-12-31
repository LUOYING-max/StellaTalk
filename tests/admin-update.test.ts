import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_VERSION,
  checkAdminUpdate,
  parseAdminRelease,
} from "../src/admin/update";

const native = vi.hoisted(() => ({ readUpdaterStatus: vi.fn() }));
vi.mock("../src/core/platform/app-updater", () => native);
const release = () => ({
  schemaVersion: 1,
  packageName: "com.stellatalk.admin",
  version: "1.0.10",
  versionCode: 11,
  sha256: "a".repeat(64),
  size: 4_000_000,
  downloadUrl: "https://www.example.test/download/admin/1.0.10/admin.apk",
  releaseNotes: "更新公告管理",
  publishedAt: "2026-11-15T01:00:00Z",
});
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubEnv(
    "VITE_ADMIN_UPDATE_URL",
    "https://www.example.test/download/admin/latest.json",
  );
  vi.stubGlobal("fetch", fetchMock);
  native.readUpdaterStatus.mockResolvedValue({
    supported: true,
    versionName: "1.0.9",
    versionCode: 10,
  });
  fetchMock.mockResolvedValue(new Response(JSON.stringify(release())));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("管理端独立更新校验", () => {
  it("使用原生实际安装版本和数字版本码，公开检查不携带后台令牌", async () => {
    const result = await checkAdminUpdate();
    expect(ADMIN_VERSION.version).toBe("1.0.13");
    expect(result).toMatchObject({
      currentVersion: "1.0.9",
      currentVersionCode: 10,
      updateAvailable: true,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://www.example.test/download/admin/latest.json",
      expect.objectContaining({
        cache: "no-store",
        credentials: "omit",
        headers: { Accept: "application/json" },
      }),
    );
  });
  it.each([
    { version: "1.0.9", versionCode: 10 },
    { version: "1.0.8", versionCode: 9 },
    { version: "1.0.10", versionCode: 9 },
  ])("相同版本或更低版本码不会触发更新：%j", async (change) => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ...release(), ...change })),
    );
    expect((await checkAdminUpdate()).updateAvailable).toBe(false);
  });
  it("拒绝版本码增加而显示版本回退的错误发布", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ...release(), version: "1.0.8" })),
    );
    await expect(checkAdminUpdate()).rejects.toThrow("版本号与版本码不一致");
  });
  it.each([
    { packageName: "com.stellatalk.app" },
    { schemaVersion: 2 },
    { sha256: "" },
    { sha256: "abcd" },
    { versionCode: 0 },
    { versionCode: 1.5 },
    { version: "1.2.3-beta" },
    { size: -1 },
    { downloadUrl: "http://example.test/app.apk" },
    { downloadUrl: "https://user:secret@example.test/app.apk" },
    { downloadUrl: "https://example.test/download.html" },
    { publishedAt: "unknown" },
  ])("拒绝不安全、缺失或串用客户端的发布信息：%j", (change) => {
    expect(() => parseAdminRelease({ ...release(), ...change })).toThrow(
      "校验失败",
    );
  });
  it("旧用户端版本接口不能被当作管理端版本信息", () => {
    expect(() =>
      parseAdminRelease({
        data: {
          clientLatestVersion: "99.0.0",
          androidDownloadUrl: "https://example.test/client.apk",
        },
      }),
    ).toThrow();
  });
  it("明确报告更新服务错误，不吞掉后续手动重试", async () => {
    fetchMock.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    await expect(checkAdminUpdate()).rejects.toThrow("HTTP 404");
    expect((await checkAdminUpdate()).updateAvailable).toBe(true);
  });
  it("原生版本读取失败时停止检查，不采用用户端构建版本", async () => {
    native.readUpdaterStatus.mockResolvedValue({
      versionName: "",
      versionCode: 0,
    });
    await expect(checkAdminUpdate()).rejects.toThrow("安装版本");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
