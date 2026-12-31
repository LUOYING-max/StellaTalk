export const MAX_BACKGROUND_SECONDS = 10;

const invalid = () => new Error("动态背景格式无效或无法读取时长。");
const be = (bytes: string, offset: number, length: number) => {
  if (offset < 0 || offset + length > bytes.length) throw invalid();
  let value = 0;
  for (let index = offset; index < offset + length; index++)
    value = value * 256 + bytes.charCodeAt(index);
  if (!Number.isSafeInteger(value)) throw invalid();
  return value;
};
const le = (bytes: string, offset: number, length: number) => {
  if (offset < 0 || offset + length > bytes.length) throw invalid();
  let value = 0;
  for (let index = offset + length - 1; index >= offset; index--)
    value = value * 256 + bytes.charCodeAt(index);
  return value;
};

function gifDuration(bytes: string): number {
  let offset = 13;
  const packed = be(bytes, 10, 1);
  if (packed & 128) offset += 3 * 2 ** ((packed & 7) + 1);
  let delay = 0;
  let total = 0;
  let frames = 0;
  const skipBlocks = () => {
    while (true) {
      const size = be(bytes, offset++, 1);
      if (!size) return;
      offset += size;
      if (offset > bytes.length) throw invalid();
    }
  };
  while (offset < bytes.length) {
    const type = be(bytes, offset++, 1);
    if (type === 0x3b) {
      if (!frames) throw invalid();
      return total / 100;
    }
    if (type === 0x21) {
      const label = be(bytes, offset++, 1);
      if (label === 0xf9) {
        if (be(bytes, offset, 1) !== 4 || be(bytes, offset + 5, 1))
          throw invalid();
        // Browsers commonly clamp a missing/very short GIF delay to 100 ms.
        delay = le(bytes, offset + 2, 2);
        if (delay < 2) delay = 10;
        offset += 6;
      } else skipBlocks();
    } else if (type === 0x2c) {
      const local = be(bytes, offset + 8, 1);
      offset += 9;
      if (local & 128) offset += 3 * 2 ** ((local & 7) + 1);
      be(bytes, offset++, 1); // LZW minimum code size.
      skipBlocks();
      total += delay || 10;
      frames++;
      delay = 0;
    } else throw invalid();
  }
  throw invalid();
}

function pngDuration(bytes: string): number | undefined {
  let offset = 8;
  let animated = false;
  let frames = 0;
  let expectedFrames = 0;
  let total = 0;
  let compensation = 0;
  while (offset + 12 <= bytes.length) {
    const size = be(bytes, offset, 4);
    const type = bytes.slice(offset + 4, offset + 8);
    const data = offset + 8;
    offset += 12 + size;
    if (offset > bytes.length) throw invalid();
    if (type === "acTL") {
      if (size !== 8 || animated) throw invalid();
      animated = true;
      expectedFrames = be(bytes, data, 4);
    }
    if (type === "fcTL") {
      if (!animated || size !== 26) throw invalid();
      const delay = Math.max(
        0.01,
        be(bytes, data + 20, 2) / (be(bytes, data + 22, 2) || 100),
      );
      const adjusted = delay - compensation;
      const next = total + adjusted;
      compensation = next - total - adjusted;
      total = next;
      frames++;
    }
    if (type === "IEND") break;
  }
  if (!animated) return;
  if (!frames || frames !== expectedFrames) throw invalid();
  return total;
}

function webpDuration(bytes: string): number | undefined {
  // Preserve existing minimal static cover records accepted before animation support.
  if (bytes.length === 12) return;
  let offset = 12;
  let animated = false;
  let frames = 0;
  let total = 0;
  let declaredAnimated = false;
  const end = le(bytes, 4, 4) + 8;
  if (end > bytes.length) throw invalid();
  while (offset + 8 <= end) {
    const type = bytes.slice(offset, offset + 4);
    const size = le(bytes, offset + 4, 4);
    const data = offset + 8;
    offset = data + size + (size % 2);
    if (offset > end) throw invalid();
    if (type === "VP8X") {
      if (size !== 10) throw invalid();
      declaredAnimated = (be(bytes, data, 1) & 2) !== 0;
    }
    if (type === "ANIM") animated = true;
    if (type === "ANMF") {
      if (size < 16) throw invalid();
      const delay = le(bytes, data + 12, 3);
      total += delay <= 10 ? 100 : delay;
      frames++;
    }
  }
  if (!declaredAnimated && !animated && !frames) return;
  if (!animated || !frames) throw invalid();
  return total / 1000;
}

function mp4Duration(bytes: string): number {
  const boxes = (start: number, end: number, depth = 0): number | undefined => {
    if (depth > 2) throw invalid();
    let offset = start;
    while (offset + 8 <= end) {
      let size = be(bytes, offset, 4);
      const type = bytes.slice(offset + 4, offset + 8);
      const header = size === 1 ? 16 : 8;
      if (size === 1) size = be(bytes, offset + 8, 8);
      if (size === 0) size = end - offset;
      if (size < header || offset + size > end) throw invalid();
      const data = offset + header;
      if (type === "moov") return boxes(data, offset + size, depth + 1);
      if (type === "mvhd") {
        const version = be(bytes, data, 1);
        if (version !== 0 && version !== 1) throw invalid();
        const time = data + (version ? 20 : 12);
        if (time + (version ? 12 : 8) > offset + size) throw invalid();
        const scale = be(bytes, time, 4);
        const ticks = be(bytes, time + 4, version ? 8 : 4);
        if (!version && ticks === 0xffffffff) throw invalid();
        return scale ? ticks / scale : NaN;
      }
      offset += size;
    }
  };
  const duration = boxes(0, bytes.length);
  if (duration === undefined) throw invalid();
  return duration;
}

function webmDuration(bytes: string): number {
  const vint = (offset: number, id: boolean) => {
    const first = be(bytes, offset, 1);
    let mask = 128;
    let length = 1;
    while (mask && !(first & mask)) {
      length++;
      mask >>= 1;
    }
    if (!mask || length > (id ? 4 : 8)) throw invalid();
    let value = id ? first : first & (mask - 1);
    let unknown = !id && value === mask - 1;
    for (let index = 1; index < length; index++) {
      const next = be(bytes, offset + index, 1);
      value = value * 256 + next;
      unknown = unknown && next === 255;
    }
    if (!unknown && !Number.isSafeInteger(value)) throw invalid();
    return { value, length, unknown };
  };
  const elements = (
    start: number,
    end: number,
    depth = 0,
  ): number | undefined => {
    if (depth > 2) throw invalid();
    let offset = start;
    let scale = 1_000_000;
    let duration: number | undefined;
    while (offset < end) {
      const id = vint(offset, true);
      const size = vint(offset + id.length, false);
      const data = offset + id.length + size.length;
      const next = size.unknown ? end : data + size.value;
      if (data > next || next > end) throw invalid();
      if (id.value === 0x18538067 || id.value === 0x1549a966) {
        const found = elements(data, next, depth + 1);
        if (found !== undefined) return found;
      } else if (id.value === 0x2ad7b1) scale = be(bytes, data, next - data);
      else if (id.value === 0x4489) {
        const length = next - data;
        if (length !== 4 && length !== 8) throw invalid();
        const buffer = Uint8Array.from(bytes.slice(data, next), (c) =>
          c.charCodeAt(0),
        );
        const view = new DataView(buffer.buffer);
        duration = length === 4 ? view.getFloat32(0) : view.getFloat64(0);
      }
      offset = next;
    }
    return duration === undefined ? undefined : (duration * scale) / 1e9;
  };
  const duration = elements(0, bytes.length);
  if (duration === undefined) throw invalid();
  return duration;
}

/** Duration of one loop, independent of an animation's repeat count. */
export function backgroundDuration(
  bytes: string,
  mime: string,
): number | undefined {
  let duration: number | undefined;
  if (mime === "image/gif") duration = gifDuration(bytes);
  else if (mime === "image/png") duration = pngDuration(bytes);
  else if (mime === "image/webp") duration = webpDuration(bytes);
  else if (mime === "video/mp4") duration = mp4Duration(bytes);
  else if (mime === "video/webm") duration = webmDuration(bytes);
  if (duration !== undefined && (!Number.isFinite(duration) || duration <= 0))
    throw invalid();
  return duration;
}

export function checkBackgroundDuration(
  bytes: string,
  mime: string,
): number | undefined {
  const duration = backgroundDuration(bytes, mime);
  if (duration !== undefined && duration > MAX_BACKGROUND_SECONDS)
    throw new Error("动态背景不能超过 10 秒。");
  return duration;
}
