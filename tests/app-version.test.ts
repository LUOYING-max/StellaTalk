import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION, compareVersions } from "../src/core/app/version";
import { checkForUpdate } from "../src/core/app/update";
import { apkFileName } from "../src/core/platform/app-updater";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});

afterEach(() => vi.unstubAllGlobals());

describe("app version and update check", () => {
  it("compares versions numerically rather than as strings", () => {
    expect(compareVersions("1.0.10", "1.0.9")).toBe(1);
    expect(compareVersions("1.2.0", "1.10.0")).toBe(-1);
    expect(compareVersions("2.0.0", "2.0.0")).toBe(0);
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("reports an available release and its links", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            name: "stellatalk",
            version: "0.2.0",
            apiVersion: "v1",
            clientMinVersion: "1.0.28",
            clientLatestVersion: "99.0.0",
            androidDownloadUrl: "https://example.test/app.apk",
            releaseNotesUrl: "https://example.test/notes",
            releaseNotes: "新增伙伴旁白\n优化素材库加载",
            channel: "stable",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await checkForUpdate();

    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/api\/v1\/version$/);
    expect(result).toMatchObject({
      latestVersion: "99.0.0",
      serverVersion: "0.2.0",
      updateAvailable: true,
      downloadUrl: "https://example.test/app.apk",
      releaseNotesUrl: "https://example.test/notes",
      releaseNotes: "新增伙伴旁白\n优化素材库加载",
    });
  });

  it("treats the current version as up to date", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: { version: "0.2.0", clientLatestVersion: APP_VERSION },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    await expect(checkForUpdate()).resolves.toMatchObject({
      currentVersion: APP_VERSION,
      latestVersion: APP_VERSION,
      updateAvailable: false,
    });
  });

  it("surfaces an unreachable update service", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await expect(checkForUpdate()).rejects.toThrow("无法连接更新服务");
  });

  it("derives a safe APK file name from the download URL", () => {
    expect(
      apkFileName("https://cdn.test/download/stellatalk-1.0.29.apk", "1.0.29"),
    ).toBe("stellatalk-1.0.29.apk");
    expect(
      apkFileName("https://cdn.test/download/..%2Fevil.apk", "1.0.29"),
    ).toBe("樱绊-1.0.29.apk");
    expect(apkFileName("https://cdn.test/download/latest", "1.0.29")).toBe(
      "樱绊-1.0.29.apk",
    );
    expect(apkFileName("not a url", "1.0.29")).toBe("樱绊-1.0.29.apk");
  });
});
