import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activateAccountDatabase, deactivateAccountDatabase, db, type StellaDatabase } from "../src/data/db";
import { authState } from "../src/core/auth/session";
import { cacheMomentStats, clearMomentStatsCache, invalidateMomentStats, peekMomentStats, readMomentStatsCache } from "../src/core/moments/stats-cache";
import type { MomentStats } from "../src/core/moments/types";

vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return { authState: reactive({ status: "anonymous", user: null, accessToken: null }) };
});
const databases = new Set<StellaDatabase>();
let accountA: string, accountB: string;
const stats = (count = 2): MomentStats => ({ postCount: count, imageCount: 1, commentCount: 4 });
function deferred() {
  let resolve!: (value: MomentStats) => void;
  const promise = new Promise<MomentStats>((done) => (resolve = done));
  return { promise, resolve };
}
async function authenticate(id: string) {
  await activateAccountDatabase(id);
  databases.add(db.settings.db as StellaDatabase);
  Object.assign(authState, { status: "authenticated", user: { id }, accessToken: `token-${id}` });
}
beforeEach(async () => {
  const suffix = crypto.randomUUID();
  accountA = `stats-a-${suffix}`;
  accountB = `stats-b-${suffix}`;
  localStorage.setItem("stellatalk:db:legacy-claim:v1", "stats-test");
  clearMomentStatsCache();
  await authenticate(accountA);
});
afterEach(async () => {
  vi.restoreAllMocks();
  clearMomentStatsCache();
  Object.assign(authState, { status: "anonymous", user: null, accessToken: null });
  deactivateAccountDatabase();
  for (const database of databases) await database.delete();
  databases.clear();
  localStorage.removeItem("stellatalk:db:legacy-claim:v1");
});

describe("主页动态统计无感缓存", () => {
  it("短时间重复进入和并发读取只请求一次，个人与伙伴统计相互独立", async () => {
    const load = vi.fn(async () => stats());
    const values = await Promise.all([cacheMomentStats(undefined, load), cacheMomentStats(undefined, load)]);
    expect(values).toEqual([stats(), stats()]);
    expect(await cacheMomentStats(undefined, load)).toEqual(stats());
    expect(load).toHaveBeenCalledTimes(1);
    await cacheMomentStats("partner", load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(peekMomentStats()).toEqual(stats());
  });
  it("清理内存模拟重启后恢复数字，缓存有效时不重新请求", async () => {
    const load = vi.fn(async () => stats());
    await cacheMomentStats("partner", load);
    clearMomentStatsCache();
    expect(await readMomentStatsCache("partner")).toEqual(stats());
    expect(await cacheMomentStats("partner", load)).toEqual(stats());
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("过期更新期间保留旧数字，成功后替换，失败也不会清空", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    await cacheMomentStats("partner", async () => stats());
    clock.mockReturnValue(now + 31_000);
    const next = deferred();
    const loading = cacheMomentStats("partner", () => next.promise);
    await vi.waitFor(() => expect(peekMomentStats("partner")).toEqual(stats()));
    next.resolve(stats(3));
    expect(await loading).toEqual(stats(3));
    invalidateMomentStats();
    await expect(cacheMomentStats("partner", async () => { throw new Error("offline"); })).rejects.toThrow("offline");
    expect(peekMomentStats("partner")).toEqual(stats(3));
  });
  it("发布、删除和评论事件使缓存过期，晚到旧请求不能覆盖更新", async () => {
    await cacheMomentStats("partner", async () => stats());
    invalidateMomentStats();
    const old = deferred();
    const load = vi.fn(() => old.promise);
    const obsolete = cacheMomentStats("partner", load);
    const rejected = expect(obsolete).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new CustomEvent("stellatalk:moments-changed"));
    expect(await cacheMomentStats("partner", async () => stats(5))).toEqual(stats(5));
    old.resolve(stats(1));
    await rejected;
    expect(peekMomentStats("partner")).toEqual(stats(5));
  });
  it("切换账号立即隔离数字，并阻止旧请求写入新账号", async () => {
    const old = deferred(), load = vi.fn(() => old.promise);
    const pending = cacheMomentStats(undefined, load);
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await authenticate(accountB);
    expect(peekMomentStats()).toBeUndefined();
    old.resolve(stats(99));
    await rejected;
    expect(await readMomentStatsCache()).toBeUndefined();
    await cacheMomentStats(undefined, async () => stats(3));
    await authenticate(accountA);
    expect(await readMomentStatsCache()).toBeUndefined();
  });
});
