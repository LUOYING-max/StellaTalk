import { reactive } from "vue";

export const LEGAL_VERSION = "2026-12-31.oss1";
export const LEGAL_CONSENT_KEY_PREFIX = "stellatalk:legal-consent:v1:";
export const legalConsentState = reactive({ revision: 0 });

interface LegalReceipt {
  accountId: string;
  version: string;
  acceptedAt: string;
}

// Storage can be unavailable in private WebViews. Explicit consent is still
// valid for that session, but must be requested again after the app restarts.
const sessionReceipts = new Map<string, LegalReceipt>();
const keyFor = (id: string) =>
  LEGAL_CONSENT_KEY_PREFIX + encodeURIComponent(id);

function validAccount(id: unknown): id is string {
  return (
    typeof id === "string" &&
    id.length > 0 &&
    id.length <= 512 &&
    id.trim() === id
  );
}

function validReceipt(
  value: unknown,
  accountId: string,
): value is LegalReceipt {
  if (!value || typeof value !== "object") return false;
  const receipt = value as Partial<LegalReceipt>;
  return (
    receipt.accountId === accountId &&
    receipt.version === LEGAL_VERSION &&
    typeof receipt.acceptedAt === "string" &&
    Number.isFinite(Date.parse(receipt.acceptedAt))
  );
}

export function hasLegalConsent(accountId?: string): boolean {
  if (!validAccount(accountId)) return false;
  if (validReceipt(sessionReceipts.get(accountId), accountId)) return true;
  try {
    const raw = localStorage.getItem(keyFor(accountId));
    if (raw !== null) return validReceipt(JSON.parse(raw), accountId);
  } catch {
    return validReceipt(sessionReceipts.get(accountId), accountId);
  }
  return validReceipt(sessionReceipts.get(accountId), accountId);
}

/** Call only after the current user has explicitly checked both agreements. */
export function recordLegalConsent(accountId: string): void {
  if (!validAccount(accountId))
    throw new Error("无法确认当前账号，请重新登录后同意协议。");
  const receipt: LegalReceipt = {
    accountId,
    version: LEGAL_VERSION,
    acceptedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(keyFor(accountId), JSON.stringify(receipt));
    sessionReceipts.delete(accountId);
  } catch {
    sessionReceipts.set(accountId, receipt);
  }
  legalConsentState.revision++;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key.startsWith(LEGAL_CONSENT_KEY_PREFIX)) {
      sessionReceipts.clear();
      legalConsentState.revision++;
    }
  });
}
