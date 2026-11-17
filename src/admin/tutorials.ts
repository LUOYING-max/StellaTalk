import { withAdminSession } from "./session";
import { TUTORIAL_MAX_BYTES, type ApiTutorial } from "../core/app/tutorial";

export function readTutorial(signal?: AbortSignal) {
  return withAdminSession<ApiTutorial>("/admin/tutorials/api-configuration", {
    signal,
  });
}
export function saveTutorial(
  input: {
    revision: number;
    title: string;
    description: string;
    enabled: boolean;
  },
  signal?: AbortSignal,
) {
  return withAdminSession<ApiTutorial>("/admin/tutorials/api-configuration", {
    method: "PUT",
    body: JSON.stringify(input),
    signal,
  });
}
export function uploadTutorial(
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
    `/admin/tutorials/api-configuration/video?revision=${revision}`,
    {
      method: "PUT",
      headers: { "Content-Type": mime },
      body: file,
      timeoutMs: 300000,
      signal,
    },
  );
}
