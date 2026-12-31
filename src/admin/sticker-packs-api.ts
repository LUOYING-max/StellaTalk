import { withAdminSession } from "./session";
import type {
  AdminStickerPackDetail,
  AdminStickerPackInput,
  AdminStickerPackPage,
  AdminStickerUpload,
} from "./sticker-packs-types";

const path = (id: string) => `/admin/sticker-packs/${encodeURIComponent(id)}`;
export const stickerPacksApi = {
  list(
    query: { q?: string; status?: string; page?: number; size?: number } = {},
    signal?: AbortSignal,
  ) {
    const parameters = new URLSearchParams({
      q: query.q || "",
      status: query.status || "",
      page: String(query.page ?? 0),
      size: String(query.size ?? 24),
    });
    return withAdminSession<AdminStickerPackPage>(
      `/admin/sticker-packs?${parameters}`,
      { signal },
    );
  },
  get(id: string, signal?: AbortSignal) {
    return withAdminSession<AdminStickerPackDetail>(path(id), { signal });
  },
  create(input: AdminStickerPackInput, signal?: AbortSignal) {
    return withAdminSession<AdminStickerPackDetail>("/admin/sticker-packs", {
      method: "POST",
      body: JSON.stringify(input),
      signal,
    });
  },
  update(id: string, input: AdminStickerPackInput, signal?: AbortSignal) {
    return withAdminSession<AdminStickerPackDetail>(path(id), {
      method: "PUT",
      body: JSON.stringify(input),
      signal,
    });
  },
  upload(id: string, input: AdminStickerUpload, signal?: AbortSignal) {
    return withAdminSession<AdminStickerPackDetail>(`${path(id)}/items`, {
      method: "POST",
      body: JSON.stringify(input),
      signal,
      timeoutMs: 30000,
    });
  },
  remove(id: string, itemId: string, revision: number, signal?: AbortSignal) {
    return withAdminSession<AdminStickerPackDetail>(
      `${path(id)}/items/${encodeURIComponent(itemId)}?revision=${revision}`,
      { method: "DELETE", signal },
    );
  },
  content(id: string, itemId: string, signal?: AbortSignal) {
    return withAdminSession<{ dataUrl: string }>(
      `${path(id)}/items/${encodeURIComponent(itemId)}/content`,
      { signal },
    );
  },
  publish(id: string, revision: number, signal?: AbortSignal) {
    return withAdminSession<AdminStickerPackDetail>(`${path(id)}/publish`, {
      method: "POST",
      body: JSON.stringify({ revision }),
      signal,
    });
  },
  withdraw(id: string, revision: number, signal?: AbortSignal) {
    return withAdminSession<AdminStickerPackDetail>(`${path(id)}/withdraw`, {
      method: "POST",
      body: JSON.stringify({ revision }),
      signal,
    });
  },
  delete(id: string, revision: number, signal?: AbortSignal) {
    return withAdminSession<void>(`${path(id)}?revision=${revision}`, {
      method: "DELETE",
      signal,
    });
  },
};
