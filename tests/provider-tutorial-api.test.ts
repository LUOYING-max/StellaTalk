import { afterEach, describe, expect, it, vi } from "vitest";
import { readApiTutorials } from "../src/core/app/tutorial";
import {
  readTutorial,
  uploadTutorial,
  saveTutorial,
  deleteTutorial,
} from "../src/admin/tutorials";
const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../src/admin/session", () => ({ withAdminSession: mocks.request }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
describe("按服务商读取与管理教程", () => {
  it("公开列表仅接受已发布的已知分类和服务器视频路径", async () => {
    const item = {
      providerId: "deepseek",
      enabled: true,
      title: "DeepSeek 教程",
      videoUrl: "/tutorial-videos/550e8400-e29b-41d4-a716-446655440000.mp4",
    };
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            data: [
              item,
              { ...item, providerId: "general" },
              { ...item, enabled: false },
              { ...item, providerId: "unknown" },
              { ...item, videoUrl: "https://other.test/v.mp4" },
              null,
            ],
          }),
        ),
      );
    vi.stubGlobal("fetch", fetcher);
    expect(await readApiTutorials()).toEqual([item]);
    expect(fetcher.mock.calls[0]![0]).toMatch(
      /\/tutorials\/api-configuration\/providers$/,
    );
  });
  it("读写上传与删除均携带对应分类，上传和删除保留版本号", async () => {
    const signal = new AbortController().signal;
    const file = new File([new Uint8Array(32)], "guide.mp4", {
      type: "video/mp4",
    });
    await readTutorial("deepseek", signal);
    await uploadTutorial("deepseek", file, 3, signal);
    await saveTutorial(
      "deepseek",
      { revision: 4, title: "教程", description: "", enabled: true },
      signal,
    );
    await deleteTutorial("deepseek", 5, signal);
    const calls = mocks.request.mock.calls;
    expect(calls.map((call) => call[0])).toEqual([
      "/admin/tutorials/api-configuration/providers/deepseek",
      "/admin/tutorials/api-configuration/providers/deepseek/video?revision=3",
      "/admin/tutorials/api-configuration/providers/deepseek",
      "/admin/tutorials/api-configuration/providers/deepseek/video?revision=5",
    ]);
    expect(calls[1]![1]).toEqual(
      expect.objectContaining({ method: "PUT", body: file, signal }),
    );
    expect(calls[3]![1]).toEqual(
      expect.objectContaining({ method: "DELETE", signal }),
    );
  });
});
