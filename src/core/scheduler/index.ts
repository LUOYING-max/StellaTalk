import { reactive } from "vue";
import { liveQuery } from "dexie";
import {
  uid,
  type Conversation,
  type Schedule,
  type ScheduleRun,
} from "../../data/models";
import { repository as repo } from "../../data/repositories";
import { db } from "../../data/db";
import { isScheduleSlotClaimed } from "../../data/repositories/schedule-run-history";
import { AppError, safeError } from "../error";
import { getEphemeralMessages, sendMessage } from "../network/chat";
import {
  assertRuntimeCurrent,
  DATA_REPLACEMENT_KEY,
  withRuntimeJob,
} from "../security/runtime";
import { showTaskCompletionNotification } from "../platform/notifications";
import {
  isNativeTaskPlatform,
  syncNativeTasks,
} from "../platform/native-tasks";

export const schedulerRuntime = reactive({
  running: false,
  lastScan: 0,
  error: "",
  revision: 0,
});
const changed = () => {
  schedulerRuntime.revision++;
  window.dispatchEvent(new Event("stellatalk:changed"));
};
const formatters = new Map<string, Intl.DateTimeFormat>();
const MINUTE = 60000;
const DAY = 86400000;
interface ActiveRun {
  run: ScheduleRun;
  renewable: boolean;
}
const activeRuns = new Map<string, ActiveRun>();

async function renewScheduleRun(id: string, active: ActiveRun): Promise<void> {
  try {
    await db.transaction("rw", db.schedule_runs, db.settings, async () => {
      const run = active.run;
      if (
        activeRuns.get(id) !== active ||
        !active.renewable ||
        run.status !== "running"
      )
        return;
      const replacement = (await db.settings.get(DATA_REPLACEMENT_KEY))?.value;
      const stored = await db.schedule_runs.get(id);
      const now = Date.now();
      if (
        (typeof replacement === "number" && replacement > now) ||
        !stored ||
        stored.status !== "running" ||
        stored.leaseExpiresAt <= now ||
        stored.scheduleId !== run.scheduleId ||
        stored.scheduledFor !== run.scheduledFor ||
        stored.startedAt !== run.startedAt
      ) {
        active.renewable = false;
        return;
      }
      await assertRuntimeCurrent("schedule", run.scheduleId);
      if (
        activeRuns.get(id) !== active ||
        !active.renewable ||
        run.status !== "running"
      )
        return;
      const leaseExpiresAt = now + 120000;
      // 只更新仍有效的租约，不用旧 run 快照覆盖状态或重建已删除记录。
      await db.schedule_runs.update(id, { leaseExpiresAt });
      run.leaseExpiresAt = leaseExpiresAt;
    });
  } catch (error) {
    if (error instanceof AppError && error.code === "DATA_REPLACING")
      active.renewable = false;
    // 与原 JS 心跳相同：续租失败显示存储错误，不改变当前生成 Promise。
    schedulerRuntime.error = new AppError("STORAGE").safeMessage;
  }
}

/** 仅续本页正在执行的 run；不扫描其他页面的运行，也不延长网络超时。 */
export async function renewScheduleRuns(): Promise<void> {
  await Promise.all(
    [...activeRuns].map(([id, active]) => renewScheduleRun(id, active)),
  );
}

function formatter(timezone: string): Intl.DateTimeFormat {
  let result = formatters.get(timezone);
  if (!result) {
    try {
      result = new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      });
    } catch {
      throw new AppError("CONFIGURATION");
    }
    formatters.set(timezone, result);
  }
  return result;
}
function civilAt(timestamp: number, timezone: string): number {
  const parts = Object.fromEntries(
    formatter(timezone)
      .formatToParts(timestamp)
      .map((p) => [p.type, p.value]),
  );
  return Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
}

/** 按时区解析墙钟时间；夏令时缺口顺延，重复时间取第一次。 */
export function localDateTimeToUtc(local: string, timezone: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!match) throw new AppError("CONFIGURATION");
  const [, y, m, d, h, min] = match;
  const civil = Date.UTC(
    Number(y),
    Number(m) - 1,
    Number(d),
    Number(h),
    Number(min),
  );
  const normalized = new Date(civil).toISOString().slice(0, 16);
  if (normalized !== local) throw new AppError("CONFIGURATION");
  const offsets = new Set<number>();
  for (
    let sample = civil - 2 * DAY;
    sample <= civil + 2 * DAY;
    sample += 6 * 3600000
  )
    offsets.add(civilAt(sample, timezone) - sample);
  const candidates = [...offsets].map((offset) => civil - offset);
  const exact = candidates
    .filter((timestamp) => civilAt(timestamp, timezone) === civil)
    .sort((a, b) => a - b);
  if (exact.length) return exact[0]!;
  const forward = candidates
    .map((timestamp) => ({
      timestamp,
      delta: civilAt(timestamp, timezone) - civil,
    }))
    .filter((v) => v.delta > 0)
    .sort((a, b) => a.delta - b.delta || a.timestamp - b.timestamp);
  if (!forward.length) throw new AppError("CONFIGURATION");
  return forward[0]!.timestamp;
}

type Timing = Pick<
  Schedule,
  "scheduleType" | "localTime" | "weekdays" | "timezone" | "nextRunAt"
>;
export function nextOccurrence(schedule: Timing, after = Date.now()): number {
  if (schedule.scheduleType === "once") return schedule.nextRunAt;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.localTime))
    throw new AppError("CONFIGURATION");
  if (
    schedule.scheduleType === "weekly" &&
    !schedule.weekdays.some((day) => day >= 0 && day <= 6)
  )
    throw new AppError("CONFIGURATION");
  const dayStart = new Date(civilAt(after, schedule.timezone));
  dayStart.setUTCHours(0, 0, 0, 0);
  for (let day = 0; day <= 14; day++) {
    const date = new Date(dayStart.getTime() + day * DAY);
    if (
      schedule.scheduleType === "weekly" &&
      !schedule.weekdays.includes(date.getUTCDay())
    )
      continue;
    const candidate = localDateTimeToUtc(
      `${date.toISOString().slice(0, 10)}T${schedule.localTime}`,
      schedule.timezone,
    );
    if (candidate > after) return candidate;
  }
  throw new AppError("CONFIGURATION");
}

function latestOccurrence(schedule: Schedule, now: number): number {
  if (schedule.scheduleType === "once") return schedule.nextRunAt;
  const date = new Date(civilAt(now, schedule.timezone));
  date.setUTCHours(0, 0, 0, 0);
  for (let day = 0; day < 15; day++) {
    const candidateDay = new Date(date.getTime() - day * DAY);
    if (
      schedule.scheduleType === "weekly" &&
      !schedule.weekdays.includes(candidateDay.getUTCDay())
    )
      continue;
    const candidate = localDateTimeToUtc(
      `${candidateDay.toISOString().slice(0, 10)}T${schedule.localTime}`,
      schedule.timezone,
    );
    if (candidate <= now) return candidate;
  }
  return schedule.nextRunAt;
}

async function advance(schedule: Schedule, now: number): Promise<void> {
  const current = await db.schedules.get(schedule.id);
  // 执行期间被修改、禁用或删除的任务不被旧快照覆盖。
  if (!current || current.updatedAt !== schedule.updatedAt || !current.enabled)
    return;
  await repo.saveSchedule({
    ...current,
    enabled: current.scheduleType !== "once",
    nextRunAt:
      current.scheduleType === "once"
        ? current.nextRunAt
        : nextOccurrence(current, now),
    updatedAt: Date.now(),
  });
}

async function performRun(schedule: Schedule, run: ScheduleRun): Promise<void> {
  const active: ActiveRun = { run, renewable: true };
  activeRuns.set(run.id, active);
  const heartbeat = setInterval(() => {
    void renewScheduleRun(run.id, active);
  }, 30000);
  try {
    if (navigator.onLine === false) throw new AppError("OFFLINE");
    const target =
      schedule.targetType === "persona"
        ? await db.personas.get(schedule.targetId)
        : await db.spaces.get(schedule.targetId);
    if (!target) throw new AppError("CONFIGURATION");
    const requested: Conversation = {
      id: uid(),
      kind: schedule.targetType === "persona" ? "private" : "group",
      title:
        schedule.targetType === "persona"
          ? `与${target.name}的对话`
          : target.name,
      createdAt: Date.now(),
      lastMessageAt: Date.now(),
      ...(schedule.targetType === "persona"
        ? { personaId: schedule.targetId }
        : { spaceId: schedule.targetId }),
    };
    const conversation = await repo.createConversation(requested);
    run.conversationId = conversation.id;
    await repo.saveRun({ ...run });
    const previousIds = new Set([
      ...(await db.messages
        .where("conversationId")
        .equals(conversation.id)
        .primaryKeys()),
      ...getEphemeralMessages(conversation.id).map((message) => message.id),
    ]);
    await sendMessage(conversation, schedule.prompt, { hidePrompt: true });
    const messages = [
      ...(await repo.messages(conversation.id, undefined, 200)),
      ...getEphemeralMessages(conversation.id),
    ];
    const replies = [
      ...new Map(messages.map((message) => [message.id, message])).values(),
    ].filter(
      (message) =>
        message.senderType === "assistant" && !previousIds.has(message.id),
    );
    const failure = replies.find(
      (m) => m.status === "failed" || m.status === "cancelled",
    );
    if (failure || !replies.length)
      throw new AppError(failure?.errorCode ?? "PROVIDER");
    run.status = "success";
    if (schedule.notificationEnabled) {
      // 系统横幅展示真正的来信，不能把任务提示词当作回复通知。
      for (const reply of replies) {
        if (reply.status !== "sent" || !reply.content.trim()) continue;
        try {
          const sender = reply.senderPersonaId
            ? await db.personas.get(reply.senderPersonaId)
            : undefined;
          await showTaskCompletionNotification(
            schedule.name,
            `${run.id}:${reply.id}`,
            conversation.id,
            {
              senderName: sender?.name || target.name,
              content: reply.content,
              avatar:
                sender?.avatar ||
                (schedule.targetType === "persona" ? "✦" : "群"),
              ...(schedule.targetType === "space"
                ? { conversationTitle: target.name }
                : {}),
            },
          );
        } catch {
          // 通知被系统拦截或插件故障不改变已经生成并保存的聊天结果。
        }
      }
    }
  } catch (error) {
    const safe = safeError(error);
    run.status = "failed";
    run.errorCode = safe.code;
    run.errorMessage = safe.safeMessage;
  } finally {
    clearInterval(heartbeat);
    active.renewable = false;
    if (activeRuns.get(run.id) === active) activeRuns.delete(run.id);
    run.finishedAt = Date.now();
    run.leaseExpiresAt = 0;
    await repo.saveRun({ ...run });
    changed();
  }
}
async function executeRun(schedule: Schedule, run: ScheduleRun): Promise<void> {
  try {
    await withRuntimeJob("schedule", schedule.id, () =>
      performRun(schedule, run),
    );
  } catch (error) {
    // 认领后遇到同任务的活动租约时，留下可解释的失败记录而非挂起记录。
    if (run.status === "running") {
      const safe = safeError(error);
      await repo.saveRun({
        ...run,
        status: "failed",
        finishedAt: Date.now(),
        leaseExpiresAt: 0,
        errorCode: safe.code,
        errorMessage: safe.safeMessage,
      });
    }
    throw error;
  }
}

export async function runScheduleNow(
  schedule: Schedule,
  retryOf?: string,
): Promise<void> {
  schedulerRuntime.error = "";
  try {
    const now = Date.now();
    // 手动执行使用新的计划时点，原运行关联保留于 retryOf。
    let stamp = now;
    while (
      (await isScheduleSlotClaimed(schedule.id, stamp)) ||
      (await db.schedule_runs
        .where("[scheduleId+scheduledFor]")
        .equals([schedule.id, stamp])
        .count())
    )
      stamp++;
    const run = await repo.claimRun(schedule.id, stamp, retryOf);
    if (run) await executeRun(schedule, run);
  } catch (error) {
    schedulerRuntime.error = safeError(error).safeMessage;
    throw error;
  }
}

let scanning: Promise<void> | undefined;
export async function scanDueTasks(): Promise<void> {
  if (scanning) return scanning;
  const scan = async () => {
    schedulerRuntime.running = true;
    schedulerRuntime.error = "";
    schedulerRuntime.lastScan = Date.now();
    try {
      // Android owns automatic runs in AlarmManager + the native worker.
      // Never fall back to a second WebView request when the bridge fails.
      if (isNativeTaskPlatform()) {
        await syncNativeTasks();
        return;
      }
      await repo.expireRunningRuns();
      const now = Date.now();
      const tasks = (
        await db.schedules.where("nextRunAt").belowOrEqual(now).toArray()
      ).filter((s) => s.enabled);
      for (const schedule of tasks) {
        const current = await db.schedules.get(schedule.id);
        if (!current?.enabled || current.updatedAt !== schedule.updatedAt)
          continue;
        const stale = now - schedule.nextRunAt > MINUTE;
        const scheduledFor =
          stale && schedule.missedPolicy === "latest"
            ? latestOccurrence(schedule, now)
            : schedule.nextRunAt;
        const run = await repo.claimRun(schedule.id, scheduledFor);
        if (!run) {
          await advance(schedule, now);
          continue;
        }
        if (stale && schedule.missedPolicy === "skip") {
          await repo.saveRun({
            ...run,
            status: "skipped",
            finishedAt: now,
            leaseExpiresAt: 0,
            errorCode: "MISSED",
            errorMessage: "页面未在计划时间运行，已按设置跳过。",
          });
        } else await executeRun(schedule, run);
        await advance(schedule, Math.max(now, Date.now()));
      }
    } catch (error) {
      schedulerRuntime.error = safeError(error).safeMessage;
    } finally {
      schedulerRuntime.running = false;
      if (isNativeTaskPlatform()) schedulerRuntime.revision++;
      else changed();
    }
  };
  scanning = (
    typeof navigator !== "undefined" && navigator.locks
      ? navigator.locks
          .request(
            "stellatalk:scheduler",
            { ifAvailable: true },
            async (lock) => {
              if (lock) await scan();
            },
          )
          .then(() => undefined)
      : scan()
  ).finally(() => {
    scanning = undefined;
  });
  return scanning;
}

export function startScheduler(): () => void {
  const scan = () => {
    void scanDueTasks();
  };
  const visible = () => {
    if (document.visibilityState === "visible") scan();
  };
  const timer = setInterval(scan, 15000);
  let mirrorTimer: ReturnType<typeof setTimeout> | undefined;
  const mirrorChanged = () => {
    if (!isNativeTaskPlatform() || mirrorTimer) return;
    mirrorTimer = setTimeout(() => {
      mirrorTimer = undefined;
      scan();
    }, 750);
  };
  // Configuration changes need to reach Android even when no task page is open.
  // Streaming messages are captured on the periodic scan, avoiding token-by-token writes.
  const configuration = isNativeTaskPlatform()
    ? liveQuery(async () =>
        Promise.all([
          db.schedules.toArray(),
          db.personas.toArray(),
          db.ai_connections.toArray(),
          db.spaces.toArray(),
          db.space_members.toArray(),
          db.settings.get("preferences"),
        ]),
      ).subscribe({
        next: mirrorChanged,
        error: () => {
          schedulerRuntime.error = new AppError("STORAGE").safeMessage;
        },
      })
    : undefined;
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("online", scan);
  const channel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("stellatalk:schedules")
      : undefined;
  if (channel)
    channel.onmessage = () => {
      schedulerRuntime.revision++;
    };
  const refresh = () => {
    channel?.postMessage("changed");
    mirrorChanged();
  };
  window.addEventListener("stellatalk:changed", refresh);
  scan();
  return () => {
    clearInterval(timer);
    clearTimeout(mirrorTimer);
    configuration?.unsubscribe();
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("online", scan);
    window.removeEventListener("stellatalk:changed", refresh);
    channel?.close();
  };
}
