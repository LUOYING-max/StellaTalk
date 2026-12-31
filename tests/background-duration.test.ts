import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  backgroundDuration,
  checkBackgroundDuration,
} from "../src/core/media/background-duration";
import {
  backgroundMime,
  isDynamicBackground,
  validateBackground,
} from "../src/core/media/background";

const bytes = (value: Buffer) => value.toString("binary");
const data = (value: Buffer, mime: string) =>
  `data:${mime};base64,${value.toString("base64")}`;
function gif(seconds: number) {
  const delay = Buffer.alloc(2);
  delay.writeUInt16LE(seconds * 100);
  return Buffer.concat([
    Buffer.from("47494638396101000100800000000000ffffff21f90400", "hex"),
    delay,
    Buffer.from("00002c00000000010001000002024401003b", "hex"),
  ]);
}
function pngChunk(type: string, body: Buffer) {
  const chunk = Buffer.alloc(body.length + 12);
  chunk.writeUInt32BE(body.length);
  chunk.write(type, 4);
  body.copy(chunk, 8);
  return chunk;
}
function apng(seconds: number) {
  const control = Buffer.alloc(8);
  control.writeUInt32BE(1);
  const frame = Buffer.alloc(26);
  frame.writeUInt16BE(seconds * 1000, 20);
  frame.writeUInt16BE(1000, 22);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    pngChunk("acTL", control),
    pngChunk("fcTL", frame),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
function webp(seconds: number) {
  const frame = Buffer.alloc(16);
  frame.writeUIntLE(seconds * 1000, 12, 3);
  const body = Buffer.concat([
    Buffer.from("WEBPANIM"),
    Buffer.from([6, 0, 0, 0]),
    Buffer.alloc(6),
    Buffer.from("ANMF"),
    Buffer.from([16, 0, 0, 0]),
    frame,
  ]);
  const header = Buffer.alloc(8);
  header.write("RIFF");
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}
function mp4(seconds: number) {
  const file = Buffer.from(readFileSync("tests/fixtures/api-tutorial.mp4"));
  const time = file.indexOf("mvhd") + 16;
  file.writeUInt32BE(1000, time);
  file.writeUInt32BE(seconds * 1000, time + 4);
  return file;
}
function webm(seconds: number) {
  const file = Buffer.from(readFileSync("tests/fixtures/background-loop.webm"));
  const time = file.indexOf(Buffer.from([0x44, 0x89, 0x88])) + 3;
  if (time < 3) throw new Error("Fixture duration missing");
  file.writeDoubleBE(seconds * 1000, time);
  return file;
}
describe("动态背景单轮时长上限", () => {
  for (const [mime, create] of [
    ["image/gif", gif],
    ["image/png", apng],
    ["image/webp", webp],
    ["video/mp4", mp4],
    ["video/webm", webm],
  ] as const) {
    it(`${mime} 接受10秒、拒绝超过10秒且不允许导入绕过`, async () => {
      const maximum = create(10);
      const oversized = create(10.01);
      expect(backgroundDuration(bytes(maximum), mime)).toBeCloseTo(10);
      expect(backgroundMime(data(maximum, mime))).toBe(mime);
      expect(checkBackgroundDuration(bytes(maximum), mime)).toBeCloseTo(10);
      expect(() => checkBackgroundDuration(bytes(oversized), mime)).toThrow(
        "不能超过 10 秒",
      );
      expect(validateBackground(data(oversized, mime))).toBe(false);
      await expect(
        isDynamicBackground(
          new File([oversized], "background", { type: mime }),
        ),
      ).rejects.toThrow("不能超过 10 秒");
    });
  }
  it("真实循环素材解析通过，截断和缺失时长的视频不能导入", () => {
    for (const [path, mime] of [
      ["background-loop.gif", "image/gif"],
      ["api-tutorial.mp4", "video/mp4"],
      ["background-loop.webm", "video/webm"],
    ] as const) {
      const file = readFileSync(`tests/fixtures/${path}`);
      expect(checkBackgroundDuration(bytes(file), mime)).toBeGreaterThan(0);
      expect(() =>
        checkBackgroundDuration(bytes(file.subarray(0, 16)), mime),
      ).toThrow();
    }
  });
  it("GIF多帧累加，不把每一帧当作独立10秒额度", () => {
    const frame = gif(6);
    const second = frame.subarray(19, frame.length - 1);
    const total = Buffer.concat([
      frame.subarray(0, frame.length - 1),
      second,
      Buffer.from([0x3b]),
    ]);
    expect(backgroundDuration(bytes(total), "image/gif")).toBe(12);
    expect(() => checkBackgroundDuration(bytes(total), "image/gif")).toThrow(
      "10 秒",
    );
  });
  it("25帧×400ms准确10秒不会因为浮点累计被拒绝", () => {
    const frame = gif(0.4);
    const payload = frame.subarray(19, frame.length - 1);
    const total = Buffer.concat([
      frame.subarray(0, 19),
      ...Array.from({ length: 25 }, () => payload),
      Buffer.from([0x3b]),
    ]);
    expect(checkBackgroundDuration(bytes(total), "image/gif")).toBe(10);
    const animatedWebp = webp(0.4);
    const frames = animatedWebp.subarray(26);
    const repeated = Buffer.concat([
      animatedWebp.subarray(0, 26),
      ...Array.from({ length: 25 }, () => frames),
    ]);
    repeated.writeUInt32LE(repeated.length - 8, 4);
    expect(checkBackgroundDuration(bytes(repeated), "image/webp")).toBe(10);
  });
});
