import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import MessageMedia from "../src/components/MessageMedia.vue";
import { db, StellaDatabase } from "../src/data/db";
import { repository } from "../src/data/repositories";
import {
  acquireMessageMedia,
  type MessageMediaLease,
} from "../src/data/message-media-cache";
import type { MediaRecord, MessageAttachment } from "../src/data/models";

let serial = 0;
let database: StellaDatabase;
let leases: MessageMediaLease[];
let views: VueWrapper[];
let created: ReturnType<typeof vi.fn>;
let revoked: ReturnType<typeof vi.fn>;
const NativeURL = URL;
const attachment: MessageAttachment = {
  id: "photo",
  kind: "image",
  name: "图片.png",
  mimeType: "image/png",
  size: 8,
  width: 240,
  height: 160,
};
const record = (id = "photo", name = "图片", bytes = 8): MediaRecord => ({
  id,
  name,
  blob: new Blob([new Uint8Array(bytes)], { type: "image/png" }),
  mimeType: "image/png",
  size: bytes,
  width: 240,
  height: 160,
  createdAt: 1,
});
function lease(
  id = "photo",
  target = database,
  changed?: (reason: "changed" | "closed") => void,
) {
  const result = acquireMessageMedia(target, id, changed);
  leases.push(result);
  return result;
}
function mounted() {
  const view = mount(MessageMedia, {
    props: { attachments: [attachment] },
    global: { stubs: { MediaPreview: true } },
  });
  views.push(view);
  return view;
}

beforeEach(async () => {
  database = new StellaDatabase(`message-media-test-${++serial}`);
  await database.open();
  leases = [];
  views = [];
  let next = 0;
  created = vi.fn(() => `blob:media-${serial}-${++next}`);
  revoked = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends NativeURL {
      static createObjectURL = created;
      static revokeObjectURL = revoked;
    },
  );
});
afterEach(async () => {
  for (const view of views) view.unmount();
  for (const entry of leases) entry.release();
  db.close();
  await database.delete();
  await flushPromises();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("附件缩略图本机缓存", () => {
  it("再次访问同步取得相同URL和Blob，不重读IndexedDB", async () => {
    await database.media.add(record());
    const get = vi.spyOn(database.media, "get");
    const first = lease();
    const value = await first.read();
    first.release();
    expect(revoked).not.toHaveBeenCalled();
    const second = lease();
    expect(second.current).toBe(value);
    expect(await second.read()).toBe(value);
    expect(get).toHaveBeenCalledTimes(1);
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("并发缩略图合并一次读取，一个组件卸载不能撤销另一个的URL", async () => {
    let resolve!: (value: MediaRecord) => void;
    const load = vi.fn(
      () =>
        new Promise<MediaRecord>((done) => {
          resolve = done;
        }),
    );
    const first = lease();
    const second = lease();
    const a = first.read(load);
    const b = second.read(load);
    first.release();
    resolve(record());
    expect(await a).toBe(await b);
    expect(load).toHaveBeenCalledTimes(1);
    expect(created).toHaveBeenCalledTimes(1);
    expect(revoked).not.toHaveBeenCalled();
    second.release();
    expect(revoked).not.toHaveBeenCalled();
  });

  it("相同附件ID在两个账号数据库之间隔离", async () => {
    const other = new StellaDatabase(`message-media-other-${serial}`);
    try {
      await other.open();
      await database.media.add(record("photo", "账号甲"));
      await other.media.add(record("photo", "账号乙"));
      const a = await lease().read();
      const b = await lease("photo", other).read();
      expect(a?.source).not.toBe(b?.source);
      expect(lease().current).toBe(a);
      expect(lease("photo", other).current).toBe(b);
    } finally {
      await other.delete();
    }
  });

  it("媒体更新使对应ID失效，旧URL保持到最后一个消费者释放", async () => {
    await database.media.add(record());
    const changed = vi.fn();
    const first = lease("photo", database, changed);
    const second = lease();
    const before = await first.read();
    await database.media.update("photo", {
      blob: record("next").blob,
      width: 480,
    });
    expect(changed).toHaveBeenCalledWith("changed");
    expect(first.current).toBeUndefined();
    const after = await lease().read();
    expect(after?.source).not.toBe(before?.source);
    expect(after?.width).toBe(480);
    first.release();
    await flushPromises();
    expect(revoked).not.toHaveBeenCalledWith(before?.source);
    second.release();
    await flushPromises();
    expect(revoked).toHaveBeenCalledExactlyOnceWith(before?.source);
  });

  it("删除或清空附件后不能返回旧Blob", async () => {
    await database.media.bulkAdd([record(), record("other")]);
    await lease().read();
    await lease("other").read();
    await database.media.delete("photo");
    expect(await lease().read()).toBeUndefined();
    await database.media.clear();
    expect(await lease("other").read()).toBeUndefined();
  });

  it("回滚的媒体修改不污染已提交缓存", async () => {
    await database.media.add(record());
    const first = lease();
    const value = await first.read();
    await expect(
      database.transaction("rw", database.media, async () => {
        await database.media.delete("photo");
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(lease().current).toBe(value);
  });

  it("读取期间发生修改时迟到旧Blob不能进入缓存", async () => {
    await database.media.add(record());
    let resolve!: (value: MediaRecord) => void;
    const first = lease();
    const pending = first.read(
      () =>
        new Promise<MediaRecord>((done) => {
          resolve = done;
        }),
    );
    await database.media.put(record("photo", "修改后的图片"));
    resolve(record("photo", "旧图片"));
    expect(await pending).toBeUndefined();
    expect(created).not.toHaveBeenCalled();
    expect(await lease().read()).toBeDefined();
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("关闭数据库清除热缓存并通知组件，迟到读取不创建URL", async () => {
    const changed = vi.fn();
    let resolve!: (value: MediaRecord) => void;
    const first = lease("photo", database, changed);
    const pending = first.read(
      () =>
        new Promise<MediaRecord>((done) => {
          resolve = done;
        }),
    );
    database.close();
    expect(changed).toHaveBeenCalledWith("closed");
    resolve(record());
    expect(await pending).toBeUndefined();
    expect(created).not.toHaveBeenCalled();
    expect(first.current).toBeUndefined();
  });

  it("相同数据库实例关闭再打开后不会复用关闭前的URL", async () => {
    await database.media.add(record());
    const first = lease();
    const before = await first.read();
    first.release();
    database.close();
    await flushPromises();
    expect(revoked).toHaveBeenCalledWith(before?.source);
    await database.open();
    const second = lease();
    expect(second.current).toBeUndefined();
    expect((await second.read())?.source).not.toBe(before?.source);
  });

  it("数量LRU有界，正在显示的图片不会因其它历史图片被驱逐", async () => {
    const pinned = lease("pinned");
    const pinnedValue = await pinned.read(async () => record("pinned"));
    let oldest = "";
    for (let i = 0; i < 40; i++) {
      const item = lease(`photo-${i}`);
      const value = await item.read(async () => record(`photo-${i}`));
      if (!i) oldest = value!.source;
      item.release();
    }
    await flushPromises();
    expect(revoked).toHaveBeenCalledWith(oldest);
    expect(revoked).not.toHaveBeenCalledWith(pinnedValue?.source);
    expect(lease("photo-0").current).toBeUndefined();
    expect(lease("photo-39").current).toBeDefined();
    expect(pinned.current).toBe(pinnedValue);
  });

  it("总Blob容量有界，不能只依赖附件数量限制", async () => {
    let oldest = "";
    for (let i = 0; i < 4; i++) {
      const item = lease(`large-${i}`);
      const value = await item.read(async () =>
        record(`large-${i}`, "大图片", 5 * 1024 * 1024),
      );
      if (!i) oldest = value!.source;
      item.release();
    }
    await flushPromises();
    expect(revoked).toHaveBeenCalledWith(oldest);
    expect(lease("large-0").current).toBeUndefined();
    expect(lease("large-3").current).toBeDefined();
  });

  it("读取失败可重试，不保留失败的pending或永久缺失缓存", async () => {
    const item = lease();
    await expect(
      item.read(async () => {
        throw new Error("unavailable");
      }),
    ).rejects.toThrow("unavailable");
    expect(await item.read(async () => record())).toBeDefined();
    const absent = lease("absent");
    expect(await absent.read(async () => undefined)).toBeUndefined();
    absent.release();
    expect(
      await lease("absent").read(async () => record("absent")),
    ).toBeDefined();
  });

  it.each(["missing", "error"])(
    "读取结束前卸载且结果为%s时释放空entry，后续访问可正常重试",
    async (result) => {
      let resolve!: (value: MediaRecord | undefined) => void;
      let reject!: (error: Error) => void;
      const first = lease();
      const pending = first.read(
        () =>
          new Promise<MediaRecord | undefined>((done, fail) => {
            resolve = done;
            reject = fail;
          }),
      );
      const outcome = pending.catch(() => undefined);
      first.release();
      if (result === "error") reject(new Error("unavailable"));
      else resolve(undefined);
      expect(await outcome).toBeUndefined();
      await flushPromises();
      const next = lease();
      const retry = vi.fn(async () => record());
      expect(next.current).toBeUndefined();
      expect(await next.read(retry)).toBeDefined();
      expect(retry).toHaveBeenCalledTimes(1);
      expect(created).toHaveBeenCalledTimes(1);
    },
  );
});

describe("聊天缩略图重入", () => {
  it("卸载后重进首个同步render直接显示原URL，不闪正在加载且不重读Blob", async () => {
    await db.open();
    const get = vi.spyOn(repository, "getMedia").mockResolvedValue(record());
    const first = mounted();
    await flushPromises();
    const source = first.get("img").attributes("src");
    first.unmount();
    const second = mounted();
    expect(second.find("img").exists()).toBe(true);
    expect(second.get("img").attributes("src")).toBe(source);
    expect(second.text()).not.toContain("正在加载");
    expect(get).toHaveBeenCalledTimes(1);
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("首次加载先按附件真实比例保留缩略图空间，加载前后不改容器尺寸规则", async () => {
    await db.open();
    let resolve!: (value: MediaRecord) => void;
    vi.spyOn(repository, "getMedia").mockImplementation(
      () =>
        new Promise<MediaRecord>((done) => {
          resolve = done;
        }),
    );
    const view = mounted();
    const frame = view.get(".media-item");
    const style = frame.attributes("style");
    expect(frame.classes()).toContain("has-dimensions");
    expect(style).toContain("--media-width: 240px");
    expect(style).toContain("--media-ratio: 1.5");
    expect(view.text()).toContain("正在加载");
    resolve(record());
    await flushPromises();
    expect(view.get(".media-item").element).toBe(frame.element);
    expect(view.get(".media-item").attributes("style")).toBe(style);
    expect(view.get("img").attributes()).toMatchObject({
      width: "240",
      height: "160",
    });
  });
});
