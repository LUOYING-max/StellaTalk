import { AppError } from "../error";

export const REPLY_IDLE_MS = 2_000;
export const REPLY_MAX_WAIT_MS = 8_000;

/** Collect accepted messages without changing their individual history records. */
export class ReplyBatch<T> {
  readonly controller = new AbortController();
  readonly startedAt = Date.now();
  count = 1;
  closed = false;
  private activityAt = this.startedAt;
  private immediate = false;
  private wake?: () => void;

  constructor(private latest: T) {}

  add(value: T): void {
    if (this.closed || this.controller.signal.aborted)
      throw new AppError("CANCELLED");
    this.latest = value;
    this.count++;
    this.touch();
  }

  touch(): void {
    if (this.closed || this.controller.signal.aborted) return;
    this.activityAt = Date.now();
    this.wake?.();
  }

  flush(): void {
    this.immediate = true;
    this.wake?.();
  }

  cancel(): void {
    this.controller.abort();
    this.wake?.();
  }

  async take(): Promise<T> {
    while (!this.immediate && !this.controller.signal.aborted) {
      const remaining =
        Math.min(
          this.startedAt + REPLY_MAX_WAIT_MS,
          this.activityAt + REPLY_IDLE_MS,
        ) - Date.now();
      if (remaining <= 0) break;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          if (this.wake === done) this.wake = undefined;
          resolve();
        };
        const timer = setTimeout(done, remaining);
        this.wake = done;
      });
    }
    this.closed = true;
    if (this.controller.signal.aborted) throw new AppError("CANCELLED");
    return this.latest;
  }
}
