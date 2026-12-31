import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  NavigationGuard,
  LocationQuery,
  RouteLocationNormalized,
  RouteMeta,
  RouterOptions,
} from "vue-router";

const harness = vi.hoisted(() => ({
  options: undefined as RouterOptions | undefined,
  guard: undefined as NavigationGuard | undefined,
  after: undefined as ((to: RouteLocationNormalized) => void) | undefined,
  auth: {
    status: "anonymous",
    user: null as { id: string } | null,
  },
  initializeAuth: vi.fn<() => Promise<string>>(),
  hasLegalConsent: vi.fn<(accountId?: string) => boolean>(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => false },
}));
vi.mock("vue-router", () => ({
  createWebHistory: vi.fn(() => ({ type: "web" })),
  createWebHashHistory: vi.fn(() => ({ type: "hash" })),
  createRouter: vi.fn((options: RouterOptions) => {
    harness.options = options;
    return {
      beforeEach: (guard: NavigationGuard) => {
        harness.guard = guard;
      },
      afterEach: (after: (to: RouteLocationNormalized) => void) => {
        harness.after = after;
      },
    };
  }),
}));
vi.mock("../src/core/auth/session", () => ({
  authState: harness.auth,
  initializeAuth: harness.initializeAuth,
}));
vi.mock("../src/core/legal/consent", () => ({
  hasLegalConsent: harness.hasLegalConsent,
}));

import "../src/app/router";

function location(
  path: string,
  meta: RouteMeta = {},
  query: LocationQuery = {},
): RouteLocationNormalized {
  return {
    path,
    fullPath: path,
    hash: "",
    query,
    params: {},
    name: undefined,
    meta,
    matched: [],
    redirectedFrom: undefined,
  };
}

async function evaluate(
  path: string,
  meta: RouteMeta = {},
  query: LocationQuery = {},
) {
  if (!harness.guard)
    throw new Error("The application guard was not registered.");
  return harness.guard(
    location(path, meta, query),
    location("/login"),
    vi.fn(),
  );
}

beforeEach(() => {
  harness.auth.status = "anonymous";
  harness.auth.user = null;
  harness.initializeAuth
    .mockReset()
    .mockImplementation(async () => harness.auth.status);
  harness.hasLegalConsent.mockReset().mockReturnValue(false);
});

describe("agreement route gates", () => {
  it.each([
    ["/legal/terms", "terms", "用户协议"],
    ["/legal/privacy", "privacy", "隐私政策"],
  ])(
    "registers a public standalone policy route: %s",
    (path, document, title) => {
      const route = harness.options?.routes.find(
        (entry) => entry.path === path,
      );

      expect(route).toMatchObject({
        meta: { public: true, legalDocument: document, title },
      });
      expect(route?.component).toBeTypeOf("function");
    },
  );

  it("registers the confirmation route as protected", () => {
    const route = harness.options?.routes.find(
      (entry) => entry.path === "/legal/consent",
    );

    expect(route).toBeDefined();
    expect(route?.meta?.public).not.toBe(true);
  });

  it.each(["/legal/terms", "/legal/privacy"])(
    "allows reading %s without initializing or checking an account",
    async (path) => {
      harness.initializeAuth.mockRejectedValue(
        new Error("Account service offline"),
      );

      expect(await evaluate(path, { public: true })).toBeUndefined();
      expect(harness.initializeAuth).not.toHaveBeenCalled();
      expect(harness.hasLegalConsent).not.toHaveBeenCalled();
    },
  );

  it.each(["/chats", "/settings/data", "/legal/consent"])(
    "requires login before visiting %s",
    async (path) => {
      expect(await evaluate(path)).toEqual({ path: "/login", replace: true });
      expect(harness.initializeAuth).toHaveBeenCalledOnce();
      expect(harness.hasLegalConsent).not.toHaveBeenCalled();
    },
  );

  it("keeps anonymous users on the login form", async () => {
    expect(await evaluate("/login")).toBeUndefined();
    expect(harness.hasLegalConsent).not.toHaveBeenCalled();
  });

  it.each([
    ["anonymous", false, "/chats", "/login"],
    ["authenticated", false, "/chats", "/legal/consent"],
    ["authenticated", false, "/login", "/legal/consent"],
    ["authenticated", true, "/login", "/chats"],
  ])(
    "preserves only the explicit replay marker through %s %s %s",
    async (status, consent, path, destination) => {
      harness.auth.status = status;
      harness.auth.user =
        status === "authenticated" ? { id: "account-a" } : null;
      harness.hasLegalConsent.mockReturnValue(consent);

      expect(
        await evaluate(
          path,
          {},
          { onboarding: "1", next: "https://example.test" },
        ),
      ).toEqual({
        path: destination,
        query: { onboarding: "1" },
        replace: true,
      });
    },
  );

  it.each([null, "", "0", "01", ["1", "1"]])(
    "does not propagate an invalid or repeated replay marker: %s",
    async (onboarding) => {
      expect(await evaluate("/chats", {}, { onboarding })).toEqual({
        path: "/login",
        replace: true,
      });
    },
  );

  it("sends an existing authenticated session without a receipt to active confirmation", async () => {
    harness.auth.status = "authenticated";
    harness.auth.user = { id: "account-a" };

    expect(await evaluate("/login")).toEqual({
      path: "/legal/consent",
      replace: true,
    });
    expect(harness.hasLegalConsent).toHaveBeenCalledWith("account-a");
  });

  it("sends an authenticated login with current consent to the workspace", async () => {
    harness.auth.status = "authenticated";
    harness.auth.user = { id: "account-a" };
    harness.hasLegalConsent.mockReturnValue(true);

    expect(await evaluate("/login")).toEqual({ path: "/chats", replace: true });
    expect(harness.hasLegalConsent).toHaveBeenCalledWith("account-a");
  });

  it.each(["/chats", "/settings/connections", "/tasks"])(
    "prevents bypassing active confirmation through %s",
    async (path) => {
      harness.auth.status = "authenticated";
      harness.auth.user = { id: "account-a" };

      expect(await evaluate(path)).toEqual({
        path: "/legal/consent",
        replace: true,
      });
      expect(harness.hasLegalConsent).toHaveBeenCalledWith("account-a");
    },
  );

  it("allows an authenticated user to reach confirmation without a receipt", async () => {
    harness.auth.status = "authenticated";
    harness.auth.user = { id: "account-a" };

    expect(await evaluate("/legal/consent")).toBeUndefined();
    expect(harness.hasLegalConsent).not.toHaveBeenCalled();
  });

  it("allows protected content only after checking the current account's receipt", async () => {
    harness.auth.status = "authenticated";
    harness.auth.user = { id: "account-b" };
    harness.hasLegalConsent.mockImplementation(
      (accountId) => accountId === "account-b",
    );

    expect(await evaluate("/chats")).toBeUndefined();
    expect(harness.hasLegalConsent).toHaveBeenCalledWith("account-b");
  });

  it("does not reuse another account's receipt after the active account changes", async () => {
    harness.auth.status = "authenticated";
    harness.auth.user = { id: "account-a" };
    harness.hasLegalConsent.mockImplementation(
      (accountId) => accountId === "account-a",
    );
    expect(await evaluate("/chats")).toBeUndefined();

    harness.auth.user = { id: "account-b" };

    expect(await evaluate("/chats")).toEqual({
      path: "/legal/consent",
      replace: true,
    });
    expect(harness.hasLegalConsent).toHaveBeenLastCalledWith("account-b");
  });

  it("checks the account restored by auth initialization before admitting the workspace", async () => {
    harness.auth.status = "restoring";
    harness.initializeAuth.mockImplementation(async () => {
      harness.auth.status = "authenticated";
      harness.auth.user = { id: "restored-account" };
      return "authenticated";
    });

    expect(await evaluate("/chats")).toEqual({
      path: "/legal/consent",
      replace: true,
    });
    expect(harness.hasLegalConsent).toHaveBeenCalledWith("restored-account");
  });

  it("never admits a restored session with no usable account identity", async () => {
    harness.auth.status = "authenticated";

    expect(await evaluate("/chats")).toEqual({
      path: "/legal/consent",
      replace: true,
    });
    expect(harness.hasLegalConsent).toHaveBeenCalledWith(undefined);
  });

  it("sets the policy page title after navigation", () => {
    if (!harness.after)
      throw new Error("The after-navigation hook was not registered.");
    harness.after(location("/legal/privacy", { title: "隐私政策" }));

    expect(document.title).toBe("隐私政策 · 樱绊");
  });
});
