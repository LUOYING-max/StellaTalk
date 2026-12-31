import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareCover } from "../src/core/media/cover";
import { computed } from "vue";
import {
  getConversationPet,
  setBuiltinPetNames,
} from "../src/core/pet/catalog";
import {
  loadSharedPetCatalog,
  snapshotSharedPet,
  validateSharedPetCatalog,
} from "../src/core/pet/shared-catalog";

vi.mock("../src/core/media/cover", () => ({ prepareCover: vi.fn() }));
const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const pet = {
  id: "public-cat",
  name: "公共小猫",
  imageUrl: "/media-packs/pets/public-cat/image?v=abcdef12",
  width: 64,
  height: 64,
  updatedAt: "2026-11-19T00:00:00Z",
};
afterEach(() => {
  setBuiltinPetNames({});
  localStorage.removeItem("stellatalk:builtin-pet-names:v1");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function imageDecoder(width = 64, height = 64) {
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = width;
      naturalHeight = height;
      onload?: () => void;
      onerror?: () => void;
      set src(value: string) {
        if (value) queueMicrotask(() => this.onload?.());
      }
    },
  );
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:pet");
      static revokeObjectURL = vi.fn();
    },
  );
}
describe("公共宠物目录与本地快照", () => {
  it("内置名称覆盖沿用原宠物ID和图集，响应式更新并缓存公共名称", async () => {
    const current = computed(() => getConversationPet("character-dusk-star"));
    const original = current.value;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            version: 1,
            items: [],
            builtins: [
              {
                id: original.id,
                name: "新暮星",
                layout: "atlas",
                revision: 1,
              },
            ],
          }),
        ),
      ),
    );
    expect(await loadSharedPetCatalog()).toEqual([]);
    expect(current.value).toMatchObject({
      id: original.id,
      name: "新暮星",
      spriteUrl: original.spriteUrl,
      layout: "atlas",
    });
    expect(localStorage.getItem("stellatalk:builtin-pet-names:v1")).toContain(
      "新暮星",
    );
  });
  it("公共动作图集下载后保留atlas布局和全部八帧", async () => {
    imageDecoder(128, 64);
    vi.mocked(prepareCover).mockResolvedValue(
      "data:image/png;base64,iVBORw0KGgo=",
    );
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(png, { headers: { "content-type": "image/png" } }),
        ),
    );
    const atlas = { ...pet, layout: "atlas" as const, width: 128, height: 64 };
    expect(await snapshotSharedPet(atlas)).toMatchObject({
      catalogId: pet.id,
      layout: "atlas",
      source: "shared",
      image: "data:image/png;base64,iVBORw0KGgo=",
    });
    expect(() =>
      validateSharedPetCatalog({
        version: 1,
        items: [{ ...atlas, height: 63 }],
      }),
    ).toThrow("条目无效");
    expect(() =>
      validateSharedPetCatalog({
        version: 1,
        items: [{ ...pet, layout: "video" }],
      }),
    ).toThrow("条目无效");
  });
  it("校验目录契约并拒绝重复、越界、外链和非法时间", () => {
    expect(validateSharedPetCatalog({ version: 1, items: [pet] })).toEqual([
      pet,
    ]);
    for (const patch of [
      { id: {} },
      { id: "../cat" },
      { name: " " },
      { imageUrl: "https://evil.test/cat.png" },
      { imageUrl: "/media-packs/pets/other/image" },
      { width: 2049 },
      { height: 0 },
      { updatedAt: "bad" },
    ])
      expect(() =>
        validateSharedPetCatalog({ version: 1, items: [{ ...pet, ...patch }] }),
      ).toThrow("条目无效");
    expect(() =>
      validateSharedPetCatalog({ version: 1, items: [pet, pet] }),
    ).toThrow();
    expect(() => validateSharedPetCatalog({ version: 2, items: [] })).toThrow();
  });
  it("公开请求不发送凭据，服务失败保留可处理错误", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ version: 1, items: [pet] })),
      )
      .mockResolvedValueOnce(new Response("", { status: 503 }));
    vi.stubGlobal("fetch", fetcher);
    expect(await loadSharedPetCatalog()).toEqual([pet]);
    expect(fetcher.mock.calls[0]![0]).toContain("includeAtlas=true");
    expect(fetcher.mock.calls[0]![1]).toMatchObject({
      credentials: "omit",
      cache: "no-cache",
    });
    await expect(loadSharedPetCatalog()).rejects.toThrow(
      "仍可选择内置或自定义",
    );
  });
  it("下载并保存完整静态位图快照，不依赖后续目录和网络", async () => {
    imageDecoder();
    vi.mocked(prepareCover).mockResolvedValue(
      "data:image/png;base64,iVBORw0KGgo=",
    );
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(png, { headers: { "content-type": "image/png" } }),
        ),
    );
    expect(await snapshotSharedPet(pet)).toEqual({
      name: pet.name,
      image: "data:image/png;base64,iVBORw0KGgo=",
      source: "shared",
      catalogId: pet.id,
      layout: "single",
    });
    expect(prepareCover).toHaveBeenCalledWith(expect.any(File), {
      maxLength: 512 * 1024,
      inputTypes: ["image/png", "image/jpeg", "image/webp"],
    });
  });
  it("拒绝超大、动画、无效格式、尺寸不符及已取消下载", async () => {
    imageDecoder(2049, 64);
    const fetcher = vi.fn().mockResolvedValue(new Response(png));
    vi.stubGlobal("fetch", fetcher);
    await expect(snapshotSharedPet(pet)).rejects.toThrow("尺寸");
    fetcher.mockResolvedValueOnce(
      new Response(png, {
        headers: { "content-length": String(2 * 1024 * 1024 + 1) },
      }),
    );
    await expect(snapshotSharedPet(pet)).rejects.toThrow("过大");
    fetcher.mockResolvedValueOnce(new Response("GIF89a"));
    await expect(snapshotSharedPet(pet)).rejects.toThrow("静态");
    fetcher.mockResolvedValueOnce(
      new Response(
        Uint8Array.from([...png, 0, 0, 0, 0, 97, 99, 84, 76, 0, 0, 0, 0]),
      ),
    );
    await expect(snapshotSharedPet(pet)).rejects.toThrow("静态");
    const request = new AbortController();
    request.abort();
    const count = fetcher.mock.calls.length;
    await expect(snapshotSharedPet(pet, request.signal)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(count);
  });
});
