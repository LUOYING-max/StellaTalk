import { db } from "../../data/db";
import type { Setting } from "../../data/models";
import { AppError } from "../error";

const JOB_PREFIX = "runtime:job:";
export const DATA_REPLACEMENT_KEY = "runtime:replacement";
const REPLACE_KEY = DATA_REPLACEMENT_KEY;
const LEASE_MS = 120_000;
const MUTATION_LOCK = "stellatalk:data";
interface JobLease {
  kind: "chat" | "schedule" | "memory";
  resourceId: string;
  owner: string;
  expiresAt: number;
}
const owner = crypto.randomUUID();
interface LocalJob {
  key: string;
  lease: JobLease;
  renewable: boolean;
}
const localJobs = new Map<string, LocalJob>();

function job(value: unknown): value is JobLease {
  return Boolean(
    value &&
    typeof value === "object" &&
    "expiresAt" in value &&
    typeof value.expiresAt === "number" &&
    "kind" in value &&
    "resourceId" in value,
  );
}
async function leases(): Promise<Setting[]> {
  return db.settings.where("key").startsWith(JOB_PREFIX).toArray();
}
export async function hasActiveChat(conversationId: string): Promise<boolean> {
  return (await leases()).some(
    (record) =>
      job(record.value) &&
      record.value.kind === "chat" &&
      record.value.resourceId === conversationId &&
      record.value.expiresAt > Date.now(),
  );
}
export async function assertRuntimeCurrent(
  kind: JobLease["kind"],
  resourceId: string,
): Promise<void> {
  const local = localJobs.get(`${kind}:${resourceId}`);
  if (!local) return;
  const stored = (await db.settings.get(local.key))?.value;
  if (
    !local.renewable ||
    !job(stored) ||
    stored.owner !== owner ||
    stored.kind !== kind ||
    stored.resourceId !== resourceId ||
    stored.expiresAt <= Date.now()
  ) {
    local.renewable = false;
    throw new AppError("DATA_REPLACING");
  }
}

async function renewRuntimeJob(
  resource: string,
  local: LocalJob,
): Promise<void> {
  try {
    await db.transaction("rw", db.settings, async () => {
      if (localJobs.get(resource) !== local || !local.renewable) return;
      const replacement = (await db.settings.get(REPLACE_KEY))?.value;
      const stored = (await db.settings.get(local.key))?.value;
      const now = Date.now();
      if (
        (typeof replacement === "number" && replacement > now) ||
        !job(stored) ||
        stored.owner !== owner ||
        stored.kind !== local.lease.kind ||
        stored.resourceId !== local.lease.resourceId ||
        stored.expiresAt <= now
      ) {
        // 撤销、过期或替换后的本页任务不能通过迟到的原生 pulse 复活。
        local.renewable = false;
        return;
      }
      if (localJobs.get(resource) !== local || !local.renewable) return;
      // update 不插入已删除记录；只刷新本页实际持有的租约。
      await db.settings.update(local.key, {
        value: { ...stored, expiresAt: now + LEASE_MS },
      });
    });
  } catch {
    /* 保留原心跳规则：最终业务写入向调用方报告存储异常。 */
  }
}

/** 原生 pulse 与 JS interval 共用；不等待任务本身，也不修改 AI 请求截止时间。 */
export async function renewRuntimeJobs(): Promise<void> {
  await Promise.all(
    [...localJobs].map(([resource, local]) => renewRuntimeJob(resource, local)),
  );
}

/** Web Locks 协调支持的浏览器；IndexedDB 租约同时提供回退和崩溃恢复依据。 */
export async function withRuntimeJob<T>(
  kind: JobLease["kind"],
  resourceId: string,
  action: () => Promise<T>,
): Promise<T> {
  const execute = async () => {
    const key = `${JOB_PREFIX}${crypto.randomUUID()}`;
    const value: JobLease = {
      kind,
      resourceId,
      owner,
      expiresAt: Date.now() + LEASE_MS,
    };
    await db.transaction("rw", db.settings, async () => {
      const replacement = (await db.settings.get(REPLACE_KEY))?.value;
      if (typeof replacement === "number" && replacement > Date.now())
        throw new AppError("DATA_REPLACING");
      if (
        (await leases()).some(
          (record) =>
            job(record.value) &&
            record.value.kind === kind &&
            record.value.resourceId === resourceId &&
            record.value.expiresAt > Date.now(),
        )
      )
        throw new AppError("JOB_BUSY");
      await db.settings.put({ key, value });
    });
    const resource = `${kind}:${resourceId}`;
    const local: LocalJob = { key, lease: value, renewable: true };
    localJobs.set(resource, local);
    const timer = setInterval(() => {
      void renewRuntimeJob(resource, local);
    }, 30_000);
    try {
      return await action();
    } finally {
      clearInterval(timer);
      local.renewable = false;
      if (localJobs.get(resource) === local) localJobs.delete(resource);
      await db.settings.delete(key);
    }
  };
  if (typeof navigator !== "undefined" && navigator.locks)
    return navigator.locks.request(MUTATION_LOCK, { mode: "shared" }, execute);
  return execute();
}

/** 不在生成期间替换业务表，防止旧请求把新恢复的数据覆盖。 */
export async function withDataReplacement<T>(
  action: () => Promise<T>,
): Promise<T> {
  const execute = async () => {
    await db.transaction("rw", db.settings, db.schedule_runs, async () => {
      const now = Date.now();
      const replacing = (await db.settings.get(REPLACE_KEY))?.value;
      const active = (await leases()).some(
        (record) => job(record.value) && record.value.expiresAt > now,
      );
      const running = await db.schedule_runs
        .where("status")
        .anyOf("pending", "running")
        .filter((run) => run.leaseExpiresAt > now)
        .count();
      if (
        active ||
        running ||
        (typeof replacing === "number" && replacing > now)
      )
        throw new AppError("DATA_BUSY");
      await db.settings.put({ key: REPLACE_KEY, value: now + LEASE_MS });
    });
    const timer = setInterval(() => {
      void db.settings
        .put({ key: REPLACE_KEY, value: Date.now() + LEASE_MS })
        .catch(() => undefined);
    }, 30_000);
    try {
      return await action();
    } finally {
      clearInterval(timer);
      await db.settings.delete(REPLACE_KEY);
    }
  };
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request(
      MUTATION_LOCK,
      { mode: "exclusive", ifAvailable: true },
      async (lock) => {
        if (!lock) throw new AppError("DATA_BUSY");
        return execute();
      },
    );
  }
  return execute();
}
