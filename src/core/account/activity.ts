import { authState, authenticatedAccountRequest } from "../auth/session";

/** Only reports account presence; no chat text, model requests or device identity. */
export function startAccountActivityReporting(): () => void {
  let disposed = false;
  let pending = false;
  let lastSentAt = 0;
  let request: AbortController | undefined;
  async function report() {
    if (
      disposed ||
      pending ||
      document.visibilityState === "hidden" ||
      authState.status !== "authenticated" ||
      !authState.accessToken ||
      (lastSentAt && Date.now() - lastSentAt < 60_000)
    )
      return;
    pending = true;
    request = new AbortController();
    try {
      await authenticatedAccountRequest<void>("/me/activity", {
        method: "POST",
        signal: request.signal,
      });
      lastSentAt = Date.now();
    } catch {
      /* Telemetry must not interrupt normal use or add error toasts. */
    } finally {
      pending = false;
    }
  }
  const onVisible = () => {
    if (document.visibilityState !== "hidden") void report();
  };
  const timer = setInterval(() => void report(), 5 * 60_000);
  document.addEventListener("visibilitychange", onVisible);
  void report();
  return () => {
    disposed = true;
    clearInterval(timer);
    request?.abort();
    document.removeEventListener("visibilitychange", onVisible);
  };
}
