import { withAdminSession } from "./session";
import { TUTORIAL_MAX_BYTES, type ApiTutorial } from "../core/app/tutorial";

function endpoint(providerId: string) {
  return `/admin/tutorials/api-configuration/providers/${encodeURIComponent(providerId)}`;
}
export function readTutorial(providerId: string, signal?: AbortSignal) {
  return withAdminSession<ApiTutorial>(endpoint(providerId), {
    signal,
  });
}
export function saveTutorial(
  providerId: string,
  input: {
    revision: number;
    title: string;
    description: string;
    enabled: boolean;
  },
  signal?: AbortSignal,
) {
  return withAdminSession<ApiTutorial>(endpoint(providerId), {
    method: "PUT",
    body: JSON.stringify(input),
    signal,
  });
}
export function uploadTutorial(
  providerId: string,
  file: File,
  revision: number,
  signal?: AbortSignal,
) {
  if (!file.size || file.size > TUTORIAL_MAX_BYTES)
    throw new Error("请选择不超过 100 MiB 的视频。");
  const extension = file.name.split(".").pop()?.toLowerCase();
  const mime =
    extension === "mp4"
      ? "video/mp4"
      : extension === "webm"
        ? "video/webm"
        : "";
  if (
    !mime ||
    (file.type &&
      file.type !== mime &&
      file.type !== "application/octet-stream")
  )
    throw new Error("仅支持 MP4 或 WebM 视频。");
  return withAdminSession<ApiTutorial>(
    `${endpoint(providerId)}/video?revision=${revision}`,
    {
      method: "PUT",
      headers: { "Content-Type": mime },
      body: file,
      timeoutMs: 300000,
      signal,
    },
  );
}
export function deleteTutorial(
  providerId: string,
  revision: number,
  signal?: AbortSignal,
) {
  return withAdminSession<ApiTutorial>(
    `${endpoint(providerId)}/video?revision=${revision}`,
    {
      method: "DELETE",
      signal,
    },
  );
}
