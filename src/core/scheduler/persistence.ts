import type { Schedule } from "../../data/models";
import { repository } from "../../data/repositories";
import {
  isNativeTaskPlatform,
  syncNativeTasks,
} from "../platform/native-tasks";

/** A visible enabled state must correspond to an acknowledged system alarm. */
export async function saveScheduledTask(schedule: Schedule): Promise<void> {
  await repository.saveSchedule(schedule);
  if (!isNativeTaskPlatform()) return;
  try {
    if (!(await syncNativeTasks()))
      throw new Error("系统定时任务正在更新，请重试。");
  } catch (cause) {
    if (schedule.enabled) {
      await repository.saveSchedule({
        ...schedule,
        enabled: false,
        updatedAt: Math.max(Date.now(), schedule.updatedAt + 1),
      });
    }
    // Also revoke a partially accepted alarm. The next scan retries a failed bridge.
    await syncNativeTasks().catch(() => undefined);
    if (typeof window !== "undefined")
      window.dispatchEvent(new Event("stellatalk:changed"));
    const detail =
      cause instanceof Error ? cause.message : "请检查系统权限后重试。";
    throw new Error(`系统定时任务未登记，任务已保存为暂停状态。${detail}`);
  }
}
