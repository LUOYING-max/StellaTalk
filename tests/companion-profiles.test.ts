import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteCompanionProfile,
  listCompanionProfiles,
  saveCompanionProfile,
} from "../src/core/account/companion-profiles";

const session = vi.hoisted(() => ({
  state: {
    status: "authenticated",
    user: { id: "account-a" } as { id: string } | null,
  },
  request: vi.fn(),
}));
vi.mock("../src/core/auth/session", () => ({
  authState: session.state,
  authenticatedAccountRequest: session.request,
  AuthApiError: class AuthApiError extends Error {},
}));

beforeEach(() => {
  session.state.status = "authenticated";
  session.state.user = { id: "account-a" };
  session.request.mockReset();
});

describe("companion appearance API", () => {
  it("uploads only the display name and avatar", async () => {
    session.request.mockResolvedValue({ data: { id: "partner-1" } });
    const persona = {
      id: "partner-1",
      name: " 小星 ",
      avatar: "星",
      systemPrompt: "private prompt",
      memory: "private memory",
      apiKey: "not-a-real-key",
      connectionId: "private-connection",
    };
    await saveCompanionProfile(persona);
    expect(session.request).toHaveBeenCalledWith("/me/companions/partner-1", {
      method: "PUT",
      body: JSON.stringify({ displayName: "小星", avatar: "星" }),
    });
  });

  it("does not upload preexisting local data without an authenticated account", async () => {
    session.state.status = "anonymous";
    session.state.user = null;
    await saveCompanionProfile({
      id: "local-partner",
      name: "本地",
      avatar: "星",
    });
    expect(await listCompanionProfiles()).toEqual([]);
    expect(session.request).not.toHaveBeenCalled();
  });

  it("deletes only the companion in the authenticated-account API", async () => {
    session.request.mockResolvedValue(undefined);
    await deleteCompanionProfile("partner-1");
    expect(session.request).toHaveBeenCalledWith("/me/companions/partner-1", {
      method: "DELETE",
    });
  });

  it.each(["../other-account", ".", "..", "a\u200bb", "a\ud800", "a".repeat(201)])("rejects invalid identifier %s before sending a request", async (id) => {
    await expect(
      saveCompanionProfile({
        id,
        name: "星",
        avatar: "星",
      }),
    ).rejects.toThrow("伙伴标识");
    expect(session.request).not.toHaveBeenCalled();
  });

  it("does not report a failed cloud save as success", async () => {
    session.request.mockRejectedValue(new Error("暂时无法保存"));
    await expect(
      saveCompanionProfile({ id: "partner-1", name: "星", avatar: "星" }),
    ).rejects.toThrow("暂时无法保存");
  });
});
