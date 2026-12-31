import type { AiConnection } from "../../data/models";
import { credentials } from "../security/credentials";
import { AppError, httpError } from "../error";
import { readJson, requestStream, validateBaseUrl } from "./transport";

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function listConnectionModels(
  connection: AiConnection,
  options: { key?: string; signal: AbortSignal },
): Promise<string[]> {
  const base = validateBaseUrl(connection.baseUrl, connection.allowLocalHttp);
  const key = options.key?.trim() || credentials.get(connection.apiKeyRef);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (connection.providerType === "anthropic") {
    headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
  } else if (connection.providerType === "gemini") {
    headers["x-goog-api-key"] = key;
  } else headers.Authorization = `Bearer ${key}`;

  const models = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor = "";
  for (let page = 0; page < 20; page++) {
    const url = new URL(`${base}/models`);
    if (connection.providerType === "anthropic") {
      url.searchParams.set("limit", "100");
      if (cursor) url.searchParams.set("after_id", cursor);
    } else if (connection.providerType === "gemini") {
      url.searchParams.set("pageSize", "100");
      if (cursor) url.searchParams.set("pageToken", cursor);
    }
    const session = await requestStream(
      url.href,
      { method: "GET", headers },
      options.signal,
      connection.requestTimeoutMs,
    );
    let response: Record<string, unknown>;
    try {
      response = object(await readJson(session));
    } finally {
      session.close();
    }
    const entries =
      connection.providerType === "gemini" ? response.models : response.data;
    if (response.error) {
      const error = object(response.error);
      throw httpError(0, [
        response.code,
        response.type,
        error.code,
        error.type,
        error.status,
      ]);
    }
    if (!Array.isArray(entries)) throw new AppError("INVALID_RESPONSE");
    for (const entry of entries) {
      const item = object(entry);
      if (
        connection.providerType === "gemini" &&
        Array.isArray(item.supportedGenerationMethods) &&
        !item.supportedGenerationMethods.includes("generateContent")
      )
        continue;
      const raw = connection.providerType === "gemini" ? item.name : item.id;
      if (typeof raw !== "string") continue;
      const id = (
        connection.providerType === "gemini"
          ? raw.replace(/^models\//, "")
          : raw
      ).trim();
      if (
        id &&
        id.length <= 200 &&
        Array.from(id).every((c) => c.charCodeAt(0) >= 32)
      )
        models.add(id);
    }
    const next =
      connection.providerType === "gemini"
        ? response.nextPageToken
        : connection.providerType === "anthropic" && response.has_more === true
          ? response.last_id
          : undefined;
    if (typeof next !== "string" || !next || seenCursors.has(next)) break;
    seenCursors.add(next);
    cursor = next;
  }
  return [...models].sort((a, b) => a.localeCompare(b));
}
