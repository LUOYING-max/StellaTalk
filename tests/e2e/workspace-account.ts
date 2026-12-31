import type { Page } from "@playwright/test";

/** Keep workspace UI tests independent of a running account server. */
export async function mockWorkspaceAccount(
  page: Page,
  options: { legalConsent?: boolean; onboarding?: boolean } = {},
) {
  await page.addInitScript(
    ({ accepted, onboarding }) => {
      sessionStorage.setItem(
        "stellatalk:auth:session:v1",
        "local-workspace-ui-test",
      );
      if (accepted)
        localStorage.setItem(
          "stellatalk:legal-consent:v1:workspace-ui-test",
          JSON.stringify({
            accountId: "workspace-ui-test",
            version: "2026-12-31.oss1",
            acceptedAt: new Date().toISOString(),
          }),
        );
      if (!onboarding)
        localStorage.setItem(
          "stellatalk:onboarding:v1:workspace-ui-test",
          JSON.stringify({
            accountId: "workspace-ui-test",
            version: "2026-11-14.3",
            status: "completed",
            finishedAt: new Date().toISOString(),
          }),
        );
    },
    {
      accepted: options.legalConsent !== false,
      onboarding: options.onboarding === true,
    },
  );
  const user = {
    id: "workspace-ui-test",
    username: "workspace-test",
    displayName: "我",
    email: "workspace@example.test",
    emailVerified: true,
    avatar: null,
    bio: "",
    locale: "zh-CN",
    timeZone: "Asia/Shanghai",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
  const records = new Map<string, Record<string, unknown>>();
  await page.route("**/api/v1/**", async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    if (path === "/me") {
      if (request.method() === "PATCH")
        Object.assign(user, request.postDataJSON(), {
          updatedAt: new Date().toISOString(),
        });
      await route.fulfill({ headers, json: { data: user } });
    } else if (path === "/me/vault" && request.method() === "GET") {
      await route.fulfill({ headers, json: { data: [...records.values()] } });
    } else if (path.startsWith("/me/vault/") && request.method() === "PUT") {
      const [, , , kind, id] = path.split("/");
      const body = request.postDataJSON();
      const record = {
        kind,
        id: decodeURIComponent(id!),
        version: body.version + 1,
        deleted: false,
        data: body.data,
        updatedAt: new Date().toISOString(),
      };
      records.set(path, record);
      await route.fulfill({ headers, json: { data: record } });
    } else {
      await route.fulfill({ status: 404, headers, json: {} });
    }
  });
}
