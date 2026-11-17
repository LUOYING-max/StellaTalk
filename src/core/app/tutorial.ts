import { ACCOUNT_API_ROOT } from "../auth/endpoint";
import { createRequestSignal } from "../network/request-signal";

export const TUTORIAL_MAX_BYTES = 100 * 1024 * 1024;
export interface ApiTutorial {
  revision: number;
  title: string;
  description: string;
  enabled: boolean;
  videoUrl: string | null;
  mimeType: string | null;
  byteSize: number;
  updatedAt: string;
}
export function tutorialVideoUrl(
  path: string | null,
  apiRoot = ACCOUNT_API_ROOT,
) {
  if (
    !path ||
    !/^\/tutorial-videos\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(mp4|webm)$/.test(
      path,
    )
  )
    return "";
  return new URL(path, apiRoot).href;
}
export async function readApiTutorial(
  signal?: AbortSignal,
): Promise<ApiTutorial | null> {
  const request = createRequestSignal(8000, signal);
  try {
    const response = await fetch(
      `${ACCOUNT_API_ROOT}/tutorials/api-configuration`,
      {
        headers: { Accept: "application/json" },
        signal: request.signal,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
      },
    );
    if (!response.ok) throw new Error("教程暂时无法读取。");
    const payload = (await response.json()) as { data?: ApiTutorial | null };
    const value = payload.data;
    if (!value) return null;
    if (
      !value.enabled ||
      typeof value.title !== "string" ||
      !tutorialVideoUrl(value.videoUrl)
    )
      return null;
    return value;
  } finally {
    request.dispose();
  }
}
