import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { validateStickerPackCatalog } from "../src/core/media/sticker-packs";

describe("基础表情资源", () => {
  it("ships all 69 verified bounded images including one animated GIF", () => {
    const root = resolve("public");
    const document = JSON.parse(
      readFileSync(
        resolve(root, "media-packs/sticker-packs/manifest.json"),
        "utf8",
      ),
    );
    const pack = validateStickerPackCatalog(document)[0]!;
    expect(pack.id).toBe("builtin-stickers-1119");
    expect(pack.items).toHaveLength(69);
    const records = JSON.parse(
      readFileSync(resolve("docs/basic-sticker-import.json"), "utf8"),
    ).items;
    expect(records).toHaveLength(69);
    for (const item of pack.items) {
      const bytes = readFileSync(resolve(root, item.url.slice(1)));
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(
        item.sha256,
      );
      expect(bytes.length).toBe(item.byteSize);
      expect(bytes.length).toBeLessThanOrEqual(512 * 1024);
      expect(item.width).toBeLessThanOrEqual(768);
      expect(item.height).toBeLessThanOrEqual(768);
      expect(
        records.some(
          (record: { assetSha256: string }) =>
            record.assetSha256 === item.sha256,
        ),
      ).toBe(true);
    }
    expect(
      readdirSync(
        resolve(root, "media-packs/sticker-packs/builtin-stickers-1119/items"),
      ),
    ).toHaveLength(69);
    const animated = records.filter(
      (record: { frames: number }) => record.frames > 1,
    );
    expect(animated).toHaveLength(1);
    expect(animated[0].frames).toBeLessThanOrEqual(200);
    expect(animated[0].durationMs).toBeGreaterThan(0);
    expect(pack.byteSize).toBeLessThan(2 * 1024 * 1024);
  });
});
