import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { db, deactivateAccountDatabase } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { useWorkspaceStore } from "../src/stores/workspace";

const account = vi.hoisted(() => ({
  state: {
    status: "anonymous",
    accessToken: null as string | null,
    user: null as null | {
      id: string;
      displayName: string;
      avatar: string | null;
      cover: string | null;
      bio: string;
    },
  },
}));
const vault = vi.hoisted(() => ({ sync: vi.fn(), resolve: vi.fn() }));
vi.mock("../src/core/account/private-vault", () => ({
  synchronizePrivateVault: vault.sync,
  resolvePrivateVaultConflict: vault.resolve,
}));
vi.mock("../src/core/auth/session", () => ({
  authState: account.state,
  updateAccountProfile: vi.fn(),
  AuthApiError: class extends Error {
    constructor(
      message: string,
      public code: string,
    ) {
      super(message);
    }
  },
}));

let pinia: Pinia;
beforeEach(async () => {
  account.state.status = "anonymous";
  account.state.accessToken = null;
  account.state.user = null;
  vault.sync.mockReset().mockResolvedValue(undefined);
  vault.resolve.mockReset().mockResolvedValue(undefined);
  localStorage.clear();
  deactivateAccountDatabase();
  await db.delete();
  await db.open();
  pinia = createPinia();
  setActivePinia(pinia);
});
afterEach(async () => {
  disposePinia(pinia);
  await db.delete();
  deactivateAccountDatabase();
  vi.restoreAllMocks();
});

function authenticatedStore() {
  // A plain mock keeps account activation explicit in these lifecycle tests.
  const store = useWorkspaceStore();
  account.state.status = "authenticated";
  account.state.accessToken = "test-token-a";
  account.state.user = {
    id: "vault-ui-account",
    displayName: "测试账号",
    avatar: null,
    cover: null,
    bio: "",
  };
  return store;
}

describe("workspace account synchronization", () => {
  it("keeps the local workspace ready when cloud synchronization fails and supports retry", async () => {
    const store = authenticatedStore();
    vault.sync.mockImplementationOnce(async () => {
      expect(store.ready).toBe(true);
      throw new Error("账号同步暂时不可用。");
    });
    await store.init();
    await vi.waitFor(() => expect(store.cloudSyncing).toBe(false));
    expect(store.ready).toBe(true);
    expect(store.storageError).toBe("");
    expect(store.cloudSyncError).toBe("账号同步暂时不可用。");
    expect(store.cloudSyncing).toBe(false);
    await store.syncPrivateData();
    expect(vault.sync).toHaveBeenCalledTimes(2);
    expect(store.cloudSyncError).toBe("");
  });

  it("shows conflict controls until an explicit resolution succeeds", async () => {
    const store = authenticatedStore();
    vault.sync.mockRejectedValueOnce(
      new Error("伙伴存在同步冲突，请选择保留版本。"),
    );
    await store.init();
    await vi.waitFor(() => expect(store.cloudSyncing).toBe(false));
    expect(store.cloudSyncConflict).toBe(true);
    expect(vault.resolve).not.toHaveBeenCalled();
    await store.resolveCloudConflict("cloud");
    expect(vault.resolve).toHaveBeenCalledWith("cloud");
    expect(store.cloudSyncConflict).toBe(false);
    expect(store.cloudSyncError).toBe("");
  });

  it("discards synchronization completion from a previous account", async () => {
    const store = authenticatedStore();
    await store.init();
    await vi.waitFor(() => expect(store.cloudSyncing).toBe(false));
    let finish!: () => void;
    vault.sync.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const read = vi.spyOn(repository, "all");
    const pending = store.syncPrivateData();
    await Promise.resolve();
    account.state.accessToken = "test-token-b";
    account.state.user = { ...account.state.user!, id: "account-b" };
    finish();
    await expect(pending).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    expect(read).not.toHaveBeenCalled();
    expect(store.cloudSyncError).toBe("");
  });

  it("never synchronizes an anonymous workspace", async () => {
    const store = useWorkspaceStore();
    await store.init();
    await store.syncPrivateData();
    expect(vault.sync).not.toHaveBeenCalled();
  });

  it("本机初始化不等待慢云同步，后台失败仍显示错误并保留本机可用", async () => {
    const store = authenticatedStore();
    let reject!: (error: Error) => void;
    vault.sync.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, fail) => {
          reject = fail;
        }),
    );
    await store.init();
    expect(store.ready).toBe(true);
    expect(store.cloudSyncing).toBe(true);
    reject(new Error("慢同步失败"));
    await vi.waitFor(() => expect(store.cloudSyncing).toBe(false));
    expect(store.cloudSyncError).toBe("慢同步失败");
    expect(store.storageError).toBe("");
    expect(store.ready).toBe(true);
  });
});
