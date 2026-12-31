import { db } from "../db";
import type { ScheduleRun } from "../models";

const deletedRunKey = (id: string) => `schedule-run:deleted:${id}`;
const claimedSlotKey = (scheduleId: string, scheduledFor: number) =>
  `schedule-run:claimed:${JSON.stringify([scheduleId, scheduledFor])}`;

export const isFinishedScheduleRun = (run: ScheduleRun): boolean =>
  run.status === "success" ||
  run.status === "failed" ||
  run.status === "skipped";

/** Keep only execution identities after a user deletes the visible history. */
export async function rememberDeletedScheduleRuns(
  runs: readonly ScheduleRun[],
): Promise<void> {
  if (!runs.length) return;
  await db.settings.bulkPut(
    runs.flatMap((run) => [
      { key: deletedRunKey(run.id), value: true },
      { key: claimedSlotKey(run.scheduleId, run.scheduledFor), value: true },
    ]),
  );
}

export async function isScheduleRunDeleted(id: string): Promise<boolean> {
  return (await db.settings.get(deletedRunKey(id)))?.value === true;
}

export async function isScheduleSlotClaimed(
  scheduleId: string,
  scheduledFor: number,
): Promise<boolean> {
  return (
    (await db.settings.get(claimedSlotKey(scheduleId, scheduledFor)))?.value ===
    true
  );
}
