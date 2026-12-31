import { backgroundMime } from "./background";
import { MAX_BACKGROUND_SECONDS } from "./background-duration";

const MAX_POSTERS = 8;
const MAX_POSTER_BYTES = 2 * 1024 * 1024;
const posters = new Map<string, string>();
const pending = new Map<string, Promise<string | undefined>>();
let posterBytes = 0;

export function cachedBackgroundVideoPoster(
  source: string,
): string | undefined {
  const poster = posters.get(source);
  if (poster) {
    posters.delete(source);
    posters.set(source, poster);
  }
  return poster;
}

function remember(source: string, poster: string) {
  if (poster.length > MAX_POSTER_BYTES) return;
  posters.set(source, poster);
  posterBytes += poster.length;
  while (posters.size > MAX_POSTERS || posterBytes > MAX_POSTER_BYTES) {
    const oldest = posters.keys().next().value;
    if (oldest === undefined) break;
    posterBytes -= posters.get(oldest)!.length;
    posters.delete(oldest);
  }
}

/** Decode the initial frame without playing or attaching a native player to the UI. */
function decodeFirstFrame(source: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const decoder = document.createElement("video");
    let finished = false;
    const finish = (poster?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      decoder.onloadedmetadata =
        decoder.onloadeddata =
        decoder.oncanplay =
        decoder.onerror =
          null;
      decoder.removeAttribute("src");
      try {
        decoder.load();
      } catch {
        /* Releasing a detached decoder is best effort on older WebViews. */
      }
      resolve(poster);
    };
    const timeout = setTimeout(() => finish(), 10_000);
    const validMetadata = () =>
      Number.isFinite(decoder.duration) &&
      decoder.duration > 0 &&
      decoder.duration <= MAX_BACKGROUND_SECONDS &&
      decoder.videoWidth > 0 &&
      decoder.videoHeight > 0 &&
      decoder.videoWidth <= 4096 &&
      decoder.videoHeight <= 4096 &&
      decoder.videoWidth * decoder.videoHeight <= 16_000_000;
    const capture = () => {
      if (finished) return;
      if (!validMetadata()) return finish();
      if (decoder.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      try {
        const scale = Math.min(
          1,
          1280 / Math.max(decoder.videoWidth, decoder.videoHeight),
        );
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(decoder.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(decoder.videoHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) return finish();
        context.drawImage(decoder, 0, 0, canvas.width, canvas.height);
        const poster = canvas.toDataURL("image/jpeg", 0.82);
        finish(
          /^data:image\/(?:jpeg|png);base64,/.test(poster) ? poster : undefined,
        );
      } catch {
        finish();
      }
    };
    decoder.preload = "auto";
    decoder.muted = decoder.defaultMuted = true;
    decoder.playsInline = true;
    decoder.controls = false;
    decoder.onloadedmetadata = () => {
      if (!validMetadata()) finish();
      else capture();
    };
    decoder.onloadeddata = decoder.oncanplay = capture;
    decoder.onerror = () => finish();
    decoder.src = source;
    decoder.load();
  });
}

/** Session-only, bounded cache; posters never enter account records or backups. */
export function loadBackgroundVideoPoster(
  source: string,
): Promise<string | undefined> {
  const cached = cachedBackgroundVideoPoster(source);
  if (cached) return Promise.resolve(cached);
  const loading = pending.get(source);
  if (loading) return loading;
  if (!backgroundMime(source)?.startsWith("video/"))
    return Promise.resolve(undefined);
  const result = decodeFirstFrame(source)
    .catch(() => undefined)
    .then((poster) => {
      if (poster) remember(source, poster);
      return poster;
    })
    .finally(() => pending.delete(source));
  pending.set(source, result);
  return result;
}
