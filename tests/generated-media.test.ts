import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  activeAccountId,
  db,
  deactivateAccountDatabase,
} from "../src/data/db";
import { generatedMediaSession } from "../src/core/media/generated";
import { repository } from "../src/data/repositories";


const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const image = { mimeType: "image/png", data: PNG };
let decodes = 0;
let decoded: (() => void) | undefined;
beforeEach(async () => {
  deactivateAccountDatabase();
  localStorage.clear();
  await db.delete();
  await db.open();
  decodes = 0;
  decoded = undefined;
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("File", NodeFile);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 1;
      naturalHeight = 1;
      onload?: () => void;
      set src(_value: string) {
        decodes++;
        const finish = () => this.onload?.();
        if (decoded) decoded = finish;
        else queueMicrotask(finish);
      }
    },
  );
});
afterEach(async () => {
  await db.delete();
  deactivateAccountDatabase();
  await db.delete();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const message = () => ({
  id: "assistant",
  conversationId: "chat",
  senderType: "assistant" as const,
  status: "sent" as const,
  createdAt: 1,
  content: "图片",
});

describe("生成媒体限流、持久化与取消清理", () => {
  it("重复片段只解码存储一次，表情kind可升级，失败后清理无引用媒体", async () => {
    const session = generatedMediaSession(
      new AbortController().signal,
      () => true,
    );
    for (let n = 0; n < 1000; n++) session.add([image]);
    session.add([{ ...image, kind: "sticker" }]);
    const answer = message();
    await session.attach(answer);
    expect(decodes).toBe(1);
    expect(await db.media.count()).toBe(1);
    expect(
      (answer as { attachments?: { kind: string }[] }).attachments?.[0]?.kind,
    ).toBe("sticker");
    await session.cleanup();
    expect(await db.media.count()).toBe(0);
  });

  it("图片解码期间取消不写媒体", async () => {
    decoded = () => {};
    const abort = new AbortController();
    const session = generatedMediaSession(abort.signal, () => true);
    session.add([image]);
    const attaching = session.attach(message());
    await vi.waitFor(() => expect(decodes).toBe(1));
    abort.abort();
    decoded!();
    await expect(attaching).rejects.toThrow();
    await session.cleanup();
    expect(await db.media.count()).toBe(0);
  });

  it("第二张图片处理时取消，保存取消消息也不会保留第一张未挂载媒体", async () => {
    let finishSecond!: () => void;
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 1;
        naturalHeight = 1;
        onload?: () => void;
        set src(_value: string) {
          decodes++;
          if (decodes === 1) queueMicrotask(() => this.onload?.());
          else finishSecond = () => this.onload?.();
        }
      },
    );
    const abort = new AbortController();
    const session = generatedMediaSession(abort.signal, () => true);
    session.add([
      image,
      {
        mimeType: "image/gif",
        data: "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      },
    ]);
    const attaching = session.attach(message());
    await vi.waitFor(() => expect(decodes).toBe(2));
    expect(await db.media.count()).toBe(1);
    abort.abort();
    finishSecond();
    await expect(attaching).rejects.toThrow();
    session.commit();
    await session.cleanup();
    expect(await db.media.count()).toBe(0);
  });

  it("附件准备后切账号，清理固定在原库，既不跨库附图也不留下孤儿", async () => {
    await activateAccountDatabase("media-original-account");
    await db.open();
    const original = db.media;
    const account = activeAccountId();
    const session = generatedMediaSession(
      new AbortController().signal,
      () => activeAccountId() === account,
    );
    session.add([image]);
    await session.attach(message());
    expect(await original.count()).toBe(1);
    await activateAccountDatabase("media-other-account");
    await db.open();
    await session.cleanup();
    expect(await original.count()).toBe(0);
    expect(await db.media.count()).toBe(0);
  });

  it("哈希期间作用域失效不会提交新媒体", async () => {
    let current = true;
    vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(async () => {
      current = false;
      return new ArrayBuffer(32);
    });
    await expect(
      repository.saveMedia(
        new Blob([Uint8Array.from(atob(PNG), (char) => char.charCodeAt(0))], {
          type: "image/png",
        }),
        { kind: "image", current: () => current },
      ),
    ).rejects.toThrow();
    expect(await db.media.count()).toBe(0);
  });

  it("其他已保存消息引用的相同媒体不会被失败清理误删", async () => {
    const session = generatedMediaSession(
      new AbortController().signal,
      () => true,
    );
    session.add([image]);
    const answer = message();
    await session.attach(answer);
    await db.messages.put(answer);
    await session.cleanup();
    expect(await db.media.count()).toBe(1);
  });
});
