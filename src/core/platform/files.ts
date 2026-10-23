import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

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
  return (name.replace(/^\.+/, "_").trim() || "StellaTalk") + extension;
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
  try {
    const result = await Share.share({
      title: options.filename,
      dialogTitle: "分享或保存文件",
      files: [file.uri],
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
