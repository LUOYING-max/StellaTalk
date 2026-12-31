// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { CONVERSATION_PETS } from "../src/core/pet/catalog";

type Artifact = { path: string; sha256: string };
type AnimationRecord = {
  kind: string;
  state: string;
  generatedAtlases: number;
  genuinelyIllustratedFrames: number;
  generation: { model: string; requests: number };
  items: {
    id: string;
    slug: string;
    layout: string;
    identitySourceSha256: string;
    prompt: Artifact;
    source: Artifact & { actualSize: number[] };
    runtime: Artifact;
    normalization: { uniformScale: number; alphaFloor: number };
    audit: { frameSha256: string[]; frameAlphaBounds: number[][] };
    visualAcceptance: string;
  }[];
};
const record = JSON.parse(
  readFileSync(resolve("docs/male-pet-animation.json"), "utf8"),
) as AnimationRecord;
const originals = JSON.parse(
  readFileSync(resolve("docs/male-pet-import.json"), "utf8"),
) as { items: { id: string; sourceSha256: string }[] };
const digest = (data: Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

/** Decode the shipped RGBA8 PNG pixels so metadata alone cannot pass the audit. */
function rgbaPixels(data: Buffer) {
  expect(data.subarray(0, 8)).toEqual(
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  );
  expect(data.toString("ascii", 12, 16)).toBe("IHDR");
  expect([data.readUInt32BE(16), data.readUInt32BE(20)]).toEqual([1536, 768]);
  expect([...data.subarray(24, 29)]).toEqual([8, 6, 0, 0, 0]);
  const chunks: Buffer[] = [];
  for (let offset = 8; offset < data.length;) {
    const length = data.readUInt32BE(offset);
    if (data.toString("ascii", offset + 4, offset + 8) === "IDAT")
      chunks.push(data.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const encoded = inflateSync(Buffer.concat(chunks));
  const stride = 1536 * 4;
  expect(encoded.length).toBe((stride + 1) * 768);
  const pixels = Buffer.alloc(stride * 768);
  for (let y = 0; y < 768; y++) {
    const filter = encoded[y * (stride + 1)]!;
    expect(filter).toBeLessThanOrEqual(4);
    for (let x = 0; x < stride; x++) {
      const left = x < 4 ? 0 : pixels[y * stride + x - 4]!;
      const up = y === 0 ? 0 : pixels[(y - 1) * stride + x]!;
      const corner = x < 4 || y === 0 ? 0 : pixels[(y - 1) * stride + x - 4]!;
      const prediction = left + up - corner;
      const distances = [
        Math.abs(prediction - left),
        Math.abs(prediction - up),
        Math.abs(prediction - corner),
      ];
      const paeth =
        distances[0]! <= distances[1]! && distances[0]! <= distances[2]!
          ? left
          : distances[1]! <= distances[2]!
            ? up
            : corner;
      const previous = [0, left, up, Math.floor((left + up) / 2), paeth][
        filter
      ]!;
      pixels[y * stride + x] = encoded[y * (stride + 1) + x + 1]! + previous;
    }
  }
  return pixels;
}

describe("男性宠物真实动作图集", () => {
  it("十一位均接入独立atlas，身份参考、提示词、原稿和成品来源可核验", () => {
    const males = CONVERSATION_PETS.filter((pet) => pet.gender === "male");
    expect(males).toHaveLength(11);
    expect(record.kind).toBe("male-chibi-base-animation-atlases");
    expect(record.state).toBe("installed-and-catalog-integrated");
    expect(record.generatedAtlases).toBe(11);
    expect(record.genuinelyIllustratedFrames).toBe(88);
    expect(record.generation).toMatchObject({
      model: "gpt-image-2",
      requests: 11,
    });
    expect(record.items.map((item) => item.id)).toEqual(
      males.map((pet) => pet.id),
    );
    for (const [index, item] of record.items.entries()) {
      expect(males[index]!.layout).toBe("atlas");
      expect(item.layout).toBe("atlas");
      expect(males[index]!.spriteUrl).toContain(`male-${item.slug}-atlas.png`);
      expect(item.identitySourceSha256).toBe(
        originals.items[index]!.sourceSha256,
      );
      expect(digest(readFileSync(resolve(item.prompt.path)))).toBe(
        item.prompt.sha256,
      );
      expect(item.source.actualSize).toEqual([1536, 1024]);
      expect(item.source.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(item.visualAcceptance).toBe(
        "root-reviewed-light-dark-and-cleanup",
      );
      expect(item.normalization.uniformScale).toBeGreaterThan(0);
      expect(item.normalization.uniformScale).toBeLessThanOrEqual(1);
      expect(item.normalization.alphaFloor).toBe(0);
    }
    expect(
      CONVERSATION_PETS.filter((pet) => pet.gender === "female"),
    ).toHaveLength(13);
    expect(CONVERSATION_PETS).toHaveLength(24);
  });

  it("实际PNG含88个非空且不同的可见帧，逐格透明留边并遵守共同高度和基线", () => {
    const allFrames = new Set<string>();
    for (const item of record.items) {
      const data = readFileSync(resolve(item.runtime.path));
      expect(digest(data)).toBe(item.runtime.sha256);
      const pixels = rgbaPixels(data);
      const bounds: number[][] = [];
      const frameHashes: string[] = [];
      for (let frame = 0; frame < 8; frame++) {
        const canonical = Buffer.alloc(384 * 384 * 4);
        let left = 384,
          top = 384,
          right = 0,
          bottom = 0,
          edgeAlpha = 0;
        for (let y = 0; y < 384; y++) {
          for (let x = 0; x < 384; x++) {
            const source =
              ((Math.floor(frame / 4) * 384 + y) * 1536 +
                (frame % 4) * 384 +
                x) *
              4;
            const alpha = pixels[source + 3]!;
            if (x === 0 || x === 383 || y === 0 || y === 383)
              edgeAlpha |= alpha;
            if (!alpha) continue;
            pixels.copy(canonical, (y * 384 + x) * 4, source, source + 4);
            left = Math.min(left, x);
            top = Math.min(top, y);
            right = Math.max(right, x + 1);
            bottom = Math.max(bottom, y + 1);
          }
        }
        expect(edgeAlpha).toBe(0);
        expect(right).toBeGreaterThan(left);
        expect(bottom).toBeGreaterThan(top);
        bounds.push([left, top, right, bottom]);
        frameHashes.push(digest(canonical));
      }
      expect(new Set(frameHashes).size).toBe(8);
      expect(frameHashes).toEqual(item.audit.frameSha256);
      expect(bounds).toEqual(item.audit.frameAlphaBounds);
      const height =
        Math.max(...bounds.map((box) => box[3]!)) -
        Math.min(...bounds.map((box) => box[1]!));
      expect(height).toBeLessThanOrEqual(273);
      expect(Math.max(...bounds.map((box) => box[3]!))).toBeLessThanOrEqual(
        378,
      );
      expect(
        Math.max(...bounds.map((box) => box[2]!)) -
          Math.min(...bounds.map((box) => box[0]!)),
      ).toBeLessThanOrEqual(363);
      frameHashes.forEach((hash) => allFrames.add(hash));
    }
    expect(allFrames.size).toBe(88);
  });
});
