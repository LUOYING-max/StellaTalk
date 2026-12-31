import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareCover } from "../src/core/media/cover";
import { isPetAtlasSize, preparePetAtlas } from "../src/core/pet/atlas";
import { readFileSync } from "node:fs";
import { CONVERSATION_PETS } from "../src/core/pet/catalog";

vi.mock("../src/core/media/cover", () => ({ prepareCover: vi.fn() }));
const png = "data:image/png;base64,iVBORw0KGgo=";
const file = () =>
  new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], "八帧.png", {
    type: "image/png",
  });
function size(width = 1536, height = 768) {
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
}
beforeEach(() => {
  vi.mocked(prepareCover).mockReset().mockResolvedValue(png);
  size();
});
afterEach(() => vi.unstubAllGlobals());
describe("八帧宠物图集", () => {
  it("后台内置目录与客户端注册表使用完全一致的稳定ID与名字", () => {
    const registry = JSON.parse(
      readFileSync(
        "backend/src/main/resources/media/builtin-pets.json",
        "utf8",
      ),
    ) as {
      pets: {
        id: string;
        name: string;
        layout: string;
        width: number;
        height: number;
      }[];
    };
    expect(
      registry.pets.map(({ id, name, layout }) => ({ id, name, layout })),
    ).toEqual(
      CONVERSATION_PETS.map(({ id, name, layout }) => ({ id, name, layout })),
    );
    expect(
      registry.pets.every((pet) => isPetAtlasSize(pet.width, pet.height)),
    ).toBe(true);
  });
  it.each([
    [512, 256],
    [1536, 768],
    [2048, 1024],
  ])("接受完整正方形单元格 %i×%i", (width, height) => {
    expect(isPetAtlasSize(width, height)).toBe(true);
  });
  it.each([
    [0, 0],
    [1536, 1536],
    [1537, 768],
    [1024, 1023],
    [2049, 1024],
    [4096, 2048],
    [6, 3],
  ])("拒绝尺寸或布局异常 %i×%i", (width, height) => {
    expect(isPetAtlasSize(width, height)).toBe(false);
  });
  it("校验原图格子后完整压缩，不裁成单帧", async () => {
    expect(await preparePetAtlas(file())).toBe(png);
    expect(prepareCover).toHaveBeenCalledWith(expect.any(File), {
      maxLength: 512 * 1024,
      inputTypes: ["image/png", "image/jpeg", "image/webp"],
    });
  });
  it("错误比例不进入压缩保存流程", async () => {
    size(1536, 1536);
    await expect(preparePetAtlas(file())).rejects.toThrow("4 列 × 2 行");
    expect(prepareCover).not.toHaveBeenCalled();
  });
  it("拒绝GIF和空文件", async () => {
    await expect(
      preparePetAtlas(new File(["GIF89a"], "walk.gif", { type: "image/gif" })),
    ).rejects.toThrow("仅支持");
    await expect(preparePetAtlas(new File([], "empty.png"))).rejects.toThrow(
      "不能为空",
    );
  });
});
