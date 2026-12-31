import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  db,
  deactivateAccountDatabase,
} from "../src/data/db";
import { collectAgentTools } from "../src/core/agent/tools";
import { normalizeMcpMedia } from "../src/core/agent/media";
import * as mcp from "../src/core/agent/mcp";
import type { Conversation, Persona } from "../src/data/models";


const scope = vi.hoisted(() => ({
  state: {
    status: "authenticated",
    accessToken: "A-token",
    user: { id: "media-A" },
  },
}));
vi.mock("../src/core/auth/session", async (original) => ({
  ...(await original()),
  authState: scope.state,
}));
const image = {
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
};
const result = {
  content: [
    {
      type: "text",
      text: JSON.stringify({
        images: [0, 1, 2, 3].map((i) => `https://images.example.test/${i}.png`),
      }),
    },
  ],
  isError: false,
};
beforeEach(() => {
  scope.state.accessToken = "A-token";
  scope.state.user = { id: "media-A" };
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
  await activateAccountDatabase("media-A");
  await db.delete();
  await activateAccountDatabase("media-B");
  await db.delete();
  deactivateAccountDatabase();
});

describe("MCP图片批次的共享容量与账户边界", () => {
  it("旧工具的两张图片未返回时切账号，不以新账号身份启动后续图片", async () => {
    await activateAccountDatabase("media-A");
    vi.spyOn(mcp, "listMcpServers").mockResolvedValue([
      {
        id: "scope",
        name: "图片",
        enabled: true,
        hasToken: false,
        url: "https://tools.example.test",
      },
    ]);
    vi.spyOn(mcp, "testMcpServer").mockResolvedValue([
      {
        serverId: "scope",
        serverName: "图片",
        name: "images",
        description: "",
        inputSchema: {},
        annotations: { readOnlyHint: true },
      },
    ]);
    vi.spyOn(mcp, "callMcpTool").mockResolvedValue(result);
    const starts: string[] = [];
    const complete: (() => void)[] = [];
    vi.spyOn(mcp, "fetchMcpImage").mockImplementation(() => {
      starts.push(scope.state.accessToken);
      return new Promise((resolve) => complete.push(() => resolve(image)));
    });
    const persona = {
      id: "scope-ai",
      agent: { enabled: true, tools: ["mcp:scope"], maxToolCalls: 3 },
    } as Persona;
    const conversation = {
      id: "scope-chat",
      personaId: persona.id,
      kind: "private",
    } as Conversation;
    const abort = new AbortController();
    const tools = await collectAgentTools(persona, conversation, abort.signal);
    const operation = tools[0]!
      .execute({}, abort.signal)
      .catch((error) => error);
    await vi.waitFor(() => expect(starts).toHaveLength(2));
    scope.state.accessToken = "B-token";
    scope.state.user = { id: "media-B" };
    await activateAccountDatabase("media-B");
    complete.forEach((finish) => finish());
    expect(await operation).toMatchObject({ code: "CANCELLED" });
    expect(starts).toEqual(["A-token", "A-token"]);
  });

  it("两位AI同时返回图片时共用两槽并等待，不因另一个批次占满而丢图", async () => {
    let active = 0;
    let peak = 0;
    const complete: (() => void)[] = [];
    const fetcher = vi.spyOn(mcp, "fetchMcpImage").mockImplementation(() => {
      if (active >= 2) return Promise.reject(new Error("MCP_MEDIA_BUSY"));
      active++;
      peak = Math.max(peak, active);
      return new Promise((resolve) =>
        complete.push(() => {
          active--;
          resolve(image);
        }),
      );
    });
    const first = normalizeMcpMedia(
      result,
      "images",
      new AbortController().signal,
    );
    const second = normalizeMcpMedia(
      result,
      "images",
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    for (let i = 0; i < 8; i++) {
      await vi.waitFor(() => expect(complete.length).toBeGreaterThan(i));
      complete[i]!();
    }
    const answers = await Promise.all([first, second]);
    expect(peak).toBe(2);
    expect(fetcher).toHaveBeenCalledTimes(8);
    expect(
      answers.every((answer) => !answer.isError && answer.images?.length === 1),
    ).toBe(true);
  });

  it("等待共享槽位时取消，不发送排队图片且不影响仍有效的另一个批次", async () => {
    const pending: (() => void)[] = [];
    const fetcher = vi
      .spyOn(mcp, "fetchMcpImage")
      .mockImplementation(
        () => new Promise((resolve) => pending.push(() => resolve(image))),
      );
    const active = normalizeMcpMedia(
      result,
      "images",
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    const abort = new AbortController();
    const waiting = normalizeMcpMedia(result, "images", abort.signal).catch(
      (error) => error,
    );
    abort.abort();
    expect(await waiting).toMatchObject({ name: "AbortError" });
    for (let i = 0; i < 4; i++) {
      await vi.waitFor(() => expect(pending.length).toBeGreaterThan(i));
      pending[i]!();
    }
    expect((await active).images).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
});
