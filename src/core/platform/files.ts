import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { bytesBase64, readBlobBytes } from "../media/attachments";

export type FileExportResult = "downloaded" | "shared" | "cancelled";

function nativeFilename(filename: string): string {
  const safe = Array.from(filename)
    .filter((character) => character.charCodeAt(0) >= 32)
    .join("")
    .replace(/[<>:"/\\|?*]/g, "_");
  const extension = safe.match(/\.[a-z0-9]{1,10}$/i)?.[0] || "";
  const stem = extension ? safe.slice(0, -extension.length) : safe;
  const encoder = new TextEncoder();
  let name = "";
  for (const character of stem) {
    if (encoder.encode(name + character).length > 220) break;
    name += character;
  }
  return (name.replace(/^\.+/, "_").trim() || "樱绊") + extension;
}

export async function exportTextFile(options: {
  content: string;
  filename: string;
  mimeType: string;
}): Promise<FileExportResult> {
  if (!Capacitor.isNativePlatform()) {
    const url = URL.createObjectURL(
      new Blob([options.content], { type: options.mimeType }),
    );
    try {
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = options.filename;
      anchor.click();
      return "downloaded";
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  // Android shares cache files through FileProvider and infers MIME from the extension.
  const path = `stella-exports/${crypto.randomUUID()}/${nativeFilename(options.filename)}`;
  const file = await Filesystem.writeFile({
    path,
    data: options.content,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
    recursive: true,
  });
  return shareCachedFile(path, file.uri, options.filename, "分享或保存文件");
}

async function shareCachedFile(
  path: string,
  uri: string,
  filename: string,
  dialogTitle: string,
): Promise<FileExportResult> {
  try {
    const result = await Share.share({
      title: filename,
      dialogTitle,
      files: [uri],
    });
    // Some Android chooser dismissals resolve without a receiving activity.
    if (result.activityType) return "shared";
    // An unidentified receiver may still be reading the file, so retain its cache.
    return "cancelled";
  } catch (cause) {
    const error = cause as { name?: string; message?: string };
    if (
      error?.name !== "AbortError" &&
      !/\b(?:cancelled|canceled)\b/i.test(error?.message || "")
    )
      throw cause;
  }
  await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(
    () => undefined,
  );
  return "cancelled";
}

export function canShareMediaFile(blob: Blob, filename: string): boolean {
  if (Capacitor.isNativePlatform()) return true;
  if (!navigator.share || !navigator.canShare) return false;
  try {
    return navigator.canShare({
      files: [new File([blob], nativeFilename(filename), { type: blob.type })],
    });
  } catch {
    return false;
  }
}

export async function exportMediaFile(options: {
  blob: Blob;
  filename: string;
  action: "save" | "share";
}): Promise<FileExportResult> {
  const filename = nativeFilename(options.filename);
  if (Capacitor.isNativePlatform()) {
    const path = `stella-exports/${crypto.randomUUID()}/${filename}`;
    const file = await Filesystem.writeFile({
      path,
      data: bytesBase64(await readBlobBytes(options.blob)),
      directory: Directory.Cache,
      recursive: true,
    });
    return shareCachedFile(path, file.uri, filename, "保存或分享图片");
  }
  if (options.action === "share") {
    if (!canShareMediaFile(options.blob, filename))
      throw new Error("当前环境不支持图片分享，可以先保存图片。");
    try {
      await navigator.share({
        title: filename,
        files: [
          new File([options.blob], filename, { type: options.blob.type }),
        ],
      });
      return "shared";
    } catch (cause) {
      const error = cause as { name?: string; message?: string };
      if (
        error?.name === "AbortError" ||
        /\b(?:cancelled|canceled)\b/i.test(error?.message || "")
      )
        return "cancelled";
      throw cause;
    }
  }
  const url = URL.createObjectURL(options.blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    return "downloaded";
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
