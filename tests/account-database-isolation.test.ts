import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  db,
  deactivateAccountDatabase,
  StellaDatabase,
} from "../src/data/db";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";
import type { AiConnection } from "../src/data/models";

const ACCOUNT_A = "account-a";
const ACCOUNT_B = "account-b";

function connection(id: string, apiKeyRef: string): AiConnection {
  return {
    id,
    providerType: "openai",
    displayName: id,
    baseUrl: "https://example.test/v1",
    apiKeyRef,
    defaultModel: "test-model",
    enabled: true,
    requestTimeoutMs: 30_000,
    maxRetries: 0,
    createdAt: 1,
    updatedAt: 1,
  };
}

async function reset() {
  credentials.lock();
  deactivateAccountDatabase();
  await db.delete();
  localStorage.clear();
  for (const account of [ACCOUNT_A, ACCOUNT_B]) {
    await new StellaDatabase(
      `stellatalk-account-${encodeURIComponent(account)}`,
    )
      .delete()
      .catch(() => undefined);
  }
}

beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  await reset();
});
afterEach(async () => {
  await reset();
  vi.unstubAllGlobals();
});

describe("per-account local databases", () => {
  it("moves the existing workspace into the first account and isolates the next", async () => {
    await repository.initialize();
    const ref = "shared-connection-ref";
    await repository.saveConnection(connection("connection-a", ref));
    await credentials.set(ref, "key-for-account-a");

    await activateAccountDatabase(ACCOUNT_A);
    credentials.lock();
    await repository.initialize();

    expect(await db.ai_connections.get("connection-a")).toBeTruthy();
    await credentials.restore([ref]);
    expect(credentials.get(ref)).toBe("key-for-account-a");

    await activateAccountDatabase(ACCOUNT_B);
    credentials.lock();
    await repository.initialize();

    expect(await db.ai_connections.count()).toBe(0);
    expect(await db.credentials.count()).toBe(0);
    await credentials.restore([ref]);
    expect(credentials.has(ref)).toBe(false);

    await repository.saveConnection(connection("connection-b", "b-ref"));
    await credentials.set("b-ref", "key-for-account-b");

    await activateAccountDatabase(ACCOUNT_A);
    credentials.lock();
    await repository.initialize();
    await credentials.restore(["shared-connection-ref"]);

    expect(await db.ai_connections.get("connection-a")).toBeTruthy();
    expect(await db.ai_connections.get("connection-b")).toBeFalsy();
    expect(credentials.get("shared-connection-ref")).toBe("key-for-account-a");
    expect(credentials.has("b-ref")).toBe(false);
  });

  it("rekeys imported connections so a backup cannot reach another account's key", async () => {
    await repository.initialize();
    await repository.saveConnection(connection("shared", "ref-a"));
    await credentials.set("ref-a", "key-for-account-a");
    const backup = await repository.exportData();

    await activateAccountDatabase(ACCOUNT_B);
    credentials.lock();
    await repository.initialize();
    await repository.importData(backup);

    const imported = await db.ai_connections.get("shared");
    expect(imported?.apiKeyRef).toBeTruthy();
    expect(imported?.apiKeyRef).not.toBe("ref-a");
    await credentials.restore(["ref-a"]);
    expect(credentials.has("ref-a")).toBe(false);
  });

  it("uses an account-scoped native credential reference on Android", async () => {
    await activateAccountDatabase(ACCOUNT_A);
    expect(credentials.nativeRef("api-key-ref")).toBe(
      `${ACCOUNT_A}:api-key-ref`,
    );
    await activateAccountDatabase(ACCOUNT_B);
    expect(credentials.nativeRef("api-key-ref")).toBe(
      `${ACCOUNT_B}:api-key-ref`,
    );
  });
});
