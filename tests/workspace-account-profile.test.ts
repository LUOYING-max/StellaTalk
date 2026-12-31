import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import {
  authState,
  loginAccount,
  logoutAccount,
  type AccountUser,
} from "../src/core/auth/session";
import { useWorkspaceStore } from "../src/stores/workspace";

const account: AccountUser = {
  id: "account-a",
  username: "stella",
  email: "stella@example.com",
  emailVerified: true,
  displayName: "云端昵称",
  avatar: null,
  cover: null,
  bio: "云端签名",
  locale: "zh-CN",
  timeZone: "Asia/Shanghai",
  createdAt: "2026-10-31T00:00:00Z",
  updatedAt: "2026-10-31T00:00:00Z",
};

const fetchMock = vi.fn<typeof fetch>();

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function login(user = account) {
  fetchMock.mockResolvedValueOnce(
    response({ accessToken: `token-${user.id}`, user }),
  );
  await loginAccount(user.username, "strong-password");
}

beforeEach(async () => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  await logoutAccount();
  fetchMock.mockReset();
  sessionStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  setActivePinia(createPinia());
});

afterEach(() => vi.unstubAllGlobals());

describe("authenticated account profiles", () => {
  it("loads the server profile without uploading or exposing another local profile", async () => {
    await repository.setSettings({
      userName: "本机旧昵称",
      userAvatar: "旧",
      userSignature: "本机旧签名",
      theme: "dark",
    });
    await login();
    const store = useWorkspaceStore();
    await store.activateAccount(account.id);
    await store.syncAccountProfile();

    expect(store.settings).toMatchObject({
      userName: "云端昵称",
      userAvatar: "",
      userSignature: "云端签名",
      userCover: "",
      theme: "dark",
    });
    // Login plus the single account vault pull performed by activation.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]![0])).toMatch(/\/api\/v1\/me\/vault$/);
    expect((await repository.getSettings()).userName).toBe("本机旧昵称");
    expect((await db.settings.get("account:profile:account-a"))?.value).toMatchObject({
      userName: "云端昵称",
    });
  });

  it("saves all edited profile fields to /me, keeps themes local, and clears images", async () => {
    await login();
    const store = useWorkspaceStore();
    await store.activateAccount(account.id);
    const updated = { ...account, displayName: "新昵称", bio: "新签名" };
    fetchMock.mockResolvedValueOnce(response(updated));
    await store.setSettings({
      userName: "新昵称",
      userAvatar: "",
      userSignature: "新签名",
      userCover: "",
      theme: "starry",
    });

    const [url, options] = fetchMock.mock.calls.find(
      ([, init]) => init?.method === "PATCH",
    )!;
    expect(String(url)).toMatch(/\/api\/v1\/me$/);
    expect(options?.method).toBe("PATCH");
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer token-account-a");
    expect(JSON.parse(String(options?.body))).toEqual({
      displayName: "新昵称", avatar: "", bio: "新签名", cover: "",
    });
    expect(store.settings).toMatchObject({ userName: "新昵称", userSignature: "新签名", theme: "starry" });
    expect(authState.user?.displayName).toBe("新昵称");
    expect((await repository.getSettings()).theme).toBe("starry");
    expect((await repository.getSettings()).userName).toBe("我");

    await store.setSettings({ theme: "dark" });
    // Login, the initial vault pull, and the single profile PATCH.
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("rejects failed cloud saves without changing profile settings or cache", async () => {
    await login();
    const store = useWorkspaceStore();
    await store.activateAccount(account.id);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      error: { code: "SERVICE_ERROR", safeMessage: "资料暂时无法保存。" },
    }), { status: 503 }));

    await expect(store.setSettings({ userSignature: "不能假装已保存" })).rejects.toThrow("资料暂时无法保存。");
    expect(store.settings.userSignature).toBe("云端签名");
    expect(authState.user?.bio).toBe("云端签名");
    expect(await db.settings.get("account:profile:account-a")).toBeUndefined();
  });

  it("discards a pending profile response after logout and another account login", async () => {
    await login();
    const store = useWorkspaceStore();
    await store.activateAccount(account.id);
    let complete!: (value: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { complete = resolve; }));
    const saving = store.setSettings({ userName: "A 的迟到昵称" });
    const rejection = expect(saving).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    const themeSaving = store.setSettings({ theme: "sakura" });
    const themeRejection = expect(themeSaving).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    await flushPromises();

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await logoutAccount();
    await login({ ...account, id: "account-b", username: "other", displayName: "B 的昵称", bio: "B 的签名" });
    await flushPromises();
    complete(response({ ...account, displayName: "A 的迟到昵称" }));
    await rejection;
    await themeRejection;

    expect(authState.user?.id).toBe("account-b");
    expect(store.settings).toMatchObject({ userName: "B 的昵称", userSignature: "B 的签名" });
    expect(await db.settings.get("account:profile:account-a")).toBeUndefined();
    expect((await repository.getSettings()).userName).toBe("我");
    expect((await repository.getSettings()).theme).toBe("light");
  });
});
