import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hasLegalConsent,
  LEGAL_CONSENT_KEY_PREFIX,
  LEGAL_VERSION,
  legalConsentState,
  recordLegalConsent,
} from "../src/core/legal/consent";

const keyFor = (accountId: string) =>
  LEGAL_CONSENT_KEY_PREFIX + encodeURIComponent(accountId);
const receipt = (
  accountId: string,
  overrides: Record<string, unknown> = {},
) => ({
  accountId,
  version: LEGAL_VERSION,
  acceptedAt: "2026-11-12T08:00:00.000Z",
  ...overrides,
});

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  // Also clear the in-memory fallback so an unavailable-storage case cannot
  // authorize a later test through module-local state.
  window.dispatchEvent(new StorageEvent("storage", { key: null }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("account legal consent receipts", () => {
  it("starts without consent and never infers acceptance for an absent account", () => {
    expect(hasLegalConsent()).toBe(false);
    expect(hasLegalConsent("account-a")).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it("records the account, current version and actual acceptance time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-12T09:10:11.000Z"));
    const revision = legalConsentState.revision;

    recordLegalConsent("account-a");

    expect(JSON.parse(localStorage.getItem(keyFor("account-a"))!)).toEqual({
      accountId: "account-a",
      version: LEGAL_VERSION,
      acceptedAt: "2026-11-12T09:10:11.000Z",
    });
    expect(hasLegalConsent("account-a")).toBe(true);
    expect(legalConsentState.revision).toBe(revision + 1);
  });

  it("isolates receipts by account and safely encodes storage keys", () => {
    const account = "account/用户:one@example.com";
    recordLegalConsent(account);

    expect(localStorage.getItem(keyFor(account))).not.toBeNull();
    expect(localStorage.getItem(LEGAL_CONSENT_KEY_PREFIX + account)).toBeNull();
    expect(hasLegalConsent(account)).toBe(true);
    expect(hasLegalConsent("account-b")).toBe(false);
    expect(hasLegalConsent("account/用户:one@example.com/other")).toBe(false);
  });

  it("accepts an existing persisted receipt only for its exact account", () => {
    localStorage.setItem(
      keyFor("account-a"),
      JSON.stringify(receipt("account-a")),
    );
    localStorage.setItem(
      keyFor("account-b"),
      JSON.stringify(receipt("account-a")),
    );

    expect(hasLegalConsent("account-a")).toBe(true);
    expect(hasLegalConsent("account-b")).toBe(false);
  });

  it.each(["2026-01-01", "2026-11-12", "2026-11-12.1"])(
    "requires fresh acceptance for the superseded agreement version %s",
    (version) => {
      localStorage.setItem(
        keyFor("account-a"),
        JSON.stringify(receipt("account-a", { version })),
      );
      expect(hasLegalConsent("account-a")).toBe(false);

      recordLegalConsent("account-a");

      expect(hasLegalConsent("account-a")).toBe(true);
      expect(
        JSON.parse(localStorage.getItem(keyFor("account-a"))!).version,
      ).toBe(LEGAL_VERSION);
    },
  );

  it.each([
    ["empty account", ""],
    ["whitespace account", " "],
    ["leading whitespace", " account-a"],
    ["trailing whitespace", "account-a "],
    ["oversized account", "a".repeat(513)],
  ])("rejects an invalid identity: %s", (_label, accountId) => {
    const revision = legalConsentState.revision;

    expect(hasLegalConsent(accountId)).toBe(false);
    expect(() => recordLegalConsent(accountId)).toThrow("无法确认当前账号");
    expect(localStorage.length).toBe(0);
    expect(legalConsentState.revision).toBe(revision);
  });

  it.each([
    ["invalid JSON", "{broken"],
    ["null", "null"],
    ["array", "[]"],
    ["boolean", "true"],
    [
      "missing account",
      JSON.stringify({
        version: LEGAL_VERSION,
        acceptedAt: "2026-11-12T08:00:00Z",
      }),
    ],
    [
      "missing version",
      JSON.stringify({
        accountId: "account-a",
        acceptedAt: "2026-11-12T08:00:00Z",
      }),
    ],
    [
      "missing timestamp",
      JSON.stringify({ accountId: "account-a", version: LEGAL_VERSION }),
    ],
    [
      "invalid timestamp",
      JSON.stringify(receipt("account-a", { acceptedAt: "not-a-date" })),
    ],
    [
      "numeric timestamp",
      JSON.stringify(receipt("account-a", { acceptedAt: 1794470400000 })),
    ],
    ["wrong account", JSON.stringify(receipt("account-b"))],
  ])("treats a damaged receipt as unaccepted: %s", (_label, raw) => {
    localStorage.setItem(keyFor("account-a"), raw);

    expect(() => hasLegalConsent("account-a")).not.toThrow();
    expect(hasLegalConsent("account-a")).toBe(false);
  });

  it("keeps explicit acceptance usable for this session if storage writes fail", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });

    expect(() => recordLegalConsent("account-a")).not.toThrow();
    expect(localStorage.getItem(keyFor("account-a"))).toBeNull();
    expect(hasLegalConsent("account-a")).toBe(true);
    expect(hasLegalConsent("account-b")).toBe(false);
  });

  it.each([
    [
      "previous-version receipt",
      JSON.stringify(receipt("account-a", { version: "2026-11-12.1" })),
    ],
    ["damaged receipt", "{broken"],
  ])(
    "uses fresh session acceptance when a %s cannot be overwritten",
    (_label, raw) => {
      localStorage.setItem(keyFor("account-a"), raw);
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Storage full", "QuotaExceededError");
      });

      recordLegalConsent("account-a");

      expect(hasLegalConsent("account-a")).toBe(true);
      expect(localStorage.getItem(keyFor("account-a"))).toBe(raw);

      window.dispatchEvent(
        new StorageEvent("storage", { key: keyFor("account-a") }),
      );

      expect(hasLegalConsent("account-a")).toBe(false);
    },
  );

  it("supports explicit session acceptance when both reads and writes are blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage denied", "SecurityError");
    });

    expect(hasLegalConsent("account-a")).toBe(false);
    recordLegalConsent("account-a");

    expect(hasLegalConsent("account-a")).toBe(true);
    expect(hasLegalConsent("account-b")).toBe(false);
  });

  it("updates reactive readers when another tab changes or removes a receipt", () => {
    const revision = legalConsentState.revision;
    localStorage.setItem(
      keyFor("account-a"),
      JSON.stringify(receipt("account-a")),
    );
    window.dispatchEvent(
      new StorageEvent("storage", { key: keyFor("account-a") }),
    );

    expect(legalConsentState.revision).toBe(revision + 1);
    expect(hasLegalConsent("account-a")).toBe(true);

    localStorage.removeItem(keyFor("account-a"));
    window.dispatchEvent(
      new StorageEvent("storage", { key: keyFor("account-a") }),
    );

    expect(legalConsentState.revision).toBe(revision + 2);
    expect(hasLegalConsent("account-a")).toBe(false);
  });

  it("clears transient acceptance when an external legal-storage update arrives", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
    recordLegalConsent("account-a");
    expect(hasLegalConsent("account-a")).toBe(true);
    const revision = legalConsentState.revision;

    window.dispatchEvent(
      new StorageEvent("storage", { key: keyFor("account-a") }),
    );

    expect(hasLegalConsent("account-a")).toBe(false);
    expect(legalConsentState.revision).toBe(revision + 1);
  });

  it("retains a valid persisted receipt after an external update clears the fallback", () => {
    localStorage.setItem(
      keyFor("account-a"),
      JSON.stringify(receipt("account-a")),
    );
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
    recordLegalConsent("account-a");
    window.dispatchEvent(
      new StorageEvent("storage", { key: keyFor("account-a") }),
    );

    expect(hasLegalConsent("account-a")).toBe(true);
  });

  it("handles storage clear notifications but ignores unrelated storage changes", () => {
    const revision = legalConsentState.revision;
    window.dispatchEvent(
      new StorageEvent("storage", { key: "stellatalk:theme" }),
    );
    expect(legalConsentState.revision).toBe(revision);

    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(legalConsentState.revision).toBe(revision + 1);
  });
});
