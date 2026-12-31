import { reactive } from "vue";

// Offer this release's guide once to every account, including existing users.
export const ONBOARDING_VERSION = "2026-11-14.3";

/** Every step opens its real workspace page; no tour data is saved for users. */
export const ONBOARDING_STEPS = [
  { id: "profile", route: "/chats", target: "profile-settings" },
  {
    id: "connections",
    route: "/settings/connections",
    target: "connection-create",
  },
  { id: "personas", route: "/settings/personas", target: "persona-create" },
  { id: "chat", route: "/chats", target: "new-chat" },
  { id: "appearance", route: "/settings/data", target: "appearance-settings" },
] as const;
export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number]["id"];
export const ONBOARDING_KEY_PREFIX = "stellatalk:onboarding:v1:";
export const onboardingState = reactive({ revision: 0 });
export type OnboardingOutcome = "completed" | "skipped";

interface OnboardingReceipt {
  accountId: string;
  version: string;
  status: OnboardingOutcome;
  finishedAt: string;
}
const sessionReceipts = new Map<string, OnboardingReceipt>();
function validAccount(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 512 &&
    value.trim() === value
  );
}
function validReceipt(
  value: unknown,
  accountId: string,
): value is OnboardingReceipt {
  if (!value || typeof value !== "object") return false;
  const receipt = value as Partial<OnboardingReceipt>;
  return (
    receipt.accountId === accountId &&
    receipt.version === ONBOARDING_VERSION &&
    (receipt.status === "completed" || receipt.status === "skipped") &&
    typeof receipt.finishedAt === "string" &&
    Number.isFinite(Date.parse(receipt.finishedAt))
  );
}
export function hasSeenOnboarding(accountId?: string): boolean {
  if (!validAccount(accountId)) return false;
  if (validReceipt(sessionReceipts.get(accountId), accountId)) return true;
  try {
    const raw = localStorage.getItem(
      ONBOARDING_KEY_PREFIX + encodeURIComponent(accountId),
    );
    return raw !== null && validReceipt(JSON.parse(raw), accountId);
  } catch {
    return validReceipt(sessionReceipts.get(accountId), accountId);
  }
}
export function finishOnboarding(
  accountId: string,
  status: OnboardingOutcome,
): void {
  if (!validAccount(accountId) || !["completed", "skipped"].includes(status))
    throw new Error("无法记录当前账号的新手引导状态。");
  const receipt: OnboardingReceipt = {
    accountId,
    version: ONBOARDING_VERSION,
    status,
    finishedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(
      ONBOARDING_KEY_PREFIX + encodeURIComponent(accountId),
      JSON.stringify(receipt),
    );
    sessionReceipts.delete(accountId);
  } catch {
    // Private WebViews can still remember dismissal until this session ends.
    sessionReceipts.set(accountId, receipt);
  }
  onboardingState.revision++;
}
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key.startsWith(ONBOARDING_KEY_PREFIX)) {
      sessionReceipts.clear();
      onboardingState.revision++;
    }
  });
}
