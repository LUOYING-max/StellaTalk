import { withAdminSession } from "./session";
import type {
  AdminAccessKeyResult,
  AdminAnnouncement,
  AdminAnnouncementInput,
  AdminAnnouncementsPage,
  AdminFeedbackDetail,
  AdminFeedbackInput,
  AdminFeedbackMessage,
  AdminFeedbackPage,
  AdminMedia,
  AdminMediaInput,
  AdminMediaPack,
  AdminMediaPage,
  AdminMediaQuery,
  AdminOverview,
  AdminUsersPage,
  AdminUsersQuery,
  AdminBuiltinMedia,
  AdminBuiltinMediaInput,
  AdminBuiltinMediaPage,
  AdminPet,
  AdminPetPage,
  AdminPetInput,
} from "./types";

function builtinPath(item: Pick<AdminBuiltinMedia, "packId" | "id">) {
  return `/admin/media/builtins/${encodeURIComponent(item.packId)}/${encodeURIComponent(item.id)}`;
}
export const adminApi = {
  listBuiltinMedia(
    query: Pick<
      AdminMediaQuery,
      "packId" | "kind" | "q" | "page" | "size"
    > = {},
    signal?: AbortSignal,
  ) {
    const params = new URLSearchParams({
      packId: query.packId || "",
      kind: query.kind || "",
      q: query.q || "",
      page: String(query.page ?? 0),
      size: String(query.size ?? 24),
    });
    return withAdminSession<AdminBuiltinMediaPage>(
      `/admin/media/builtins?${params}`,
      { signal },
    );
  },
  updateBuiltinMedia(
    item: Pick<AdminBuiltinMedia, "packId" | "id">,
    input: AdminBuiltinMediaInput,
    signal?: AbortSignal,
  ) {
    return withAdminSession<AdminBuiltinMedia>(builtinPath(item), {
      method: "PUT",
      body: JSON.stringify(input),
      signal,
    });
  },
  deleteBuiltinMedia(
    item: Pick<AdminBuiltinMedia, "packId" | "id">,
    revision: number,
    signal?: AbortSignal,
  ) {
    return withAdminSession<void>(`${builtinPath(item)}?revision=${revision}`, {
      method: "DELETE",
      signal,
    });
  },
  restoreBuiltinMedia(
    item: Pick<AdminBuiltinMedia, "packId" | "id">,
    revision: number,
    signal?: AbortSignal,
  ) {
    return withAdminSession<AdminBuiltinMedia>(`${builtinPath(item)}/restore`, {
      method: "POST",
      body: JSON.stringify({ revision }),
      signal,
    });
  },
  getBuiltinMediaContent(
    item: Pick<AdminBuiltinMedia, "packId" | "id">,
    signal?: AbortSignal,
  ) {
    return withAdminSession<{ dataUrl: string }>(
      `${builtinPath(item)}/content`,
      { signal },
    );
  },
  pets(
    query: { q?: string; status?: string; page?: number; size?: number } = {},
    signal?: AbortSignal,
  ) {
    const params = new URLSearchParams({
      q: query.q || "",
      status: query.status || "",
      page: String(query.page ?? 0),
      size: String(query.size ?? 24),
    });
    return withAdminSession<AdminPetPage>(`/admin/pets?${params}`, { signal });
  },
  createPet(input: AdminPetInput, signal?: AbortSignal) {
    return withAdminSession<AdminPet>("/admin/pets", {
      method: "POST",
      body: JSON.stringify(input),
      signal,
    });
  },
  updatePet(id: string, input: AdminPetInput, signal?: AbortSignal) {
    return withAdminSession<AdminPet>(`/admin/pets/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
      signal,
    });
  },
  petContent(id: string, signal?: AbortSignal) {
    return withAdminSession<{ dataUrl: string }>(
      `/admin/pets/${encodeURIComponent(id)}/content`,
      { signal },
    );
  },
  publishPet(id: string, revision: number, signal?: AbortSignal) {
    return withAdminSession<AdminPet>(
      `/admin/pets/${encodeURIComponent(id)}/publish`,
      { method: "POST", body: JSON.stringify({ revision }), signal },
    );
  },
  withdrawPet(id: string, revision: number, signal?: AbortSignal) {
    return withAdminSession<AdminPet>(
      `/admin/pets/${encodeURIComponent(id)}/withdraw`,
      { method: "POST", body: JSON.stringify({ revision }), signal },
    );
  },
  deletePet(id: string, revision: number, signal?: AbortSignal) {
    return withAdminSession<void>(
      `/admin/pets/${encodeURIComponent(id)}?revision=${revision}`,
      { method: "DELETE", signal },
    );
  },
  mediaPacks(signal?: AbortSignal) {
    return withAdminSession<{ items: AdminMediaPack[] }>("/admin/media/packs", {
      signal,
    });
  },
  media(query: AdminMediaQuery = {}, signal?: AbortSignal) {
    const params = new URLSearchParams({
      packId: query.packId || "",
      kind: query.kind || "",
      status: query.status || "",
      q: query.q || "",
      page: String(query.page ?? 0),
      size: String(query.size ?? 24),
    });
    return withAdminSession<AdminMediaPage>(`/admin/media?${params}`, {
      signal,
    });
  },
  mediaDetail(id: string, signal?: AbortSignal) {
    return withAdminSession<AdminMedia>(
      `/admin/media/${encodeURIComponent(id)}`,
      { signal },
    );
  },
  mediaContent(id: string, signal?: AbortSignal) {
    return withAdminSession<{ dataUrl: string }>(
      `/admin/media/${encodeURIComponent(id)}/content`,
      { signal },
    );
  },
  createMedia(input: AdminMediaInput, signal?: AbortSignal) {
    return withAdminSession<AdminMedia>("/admin/media", {
      method: "POST",
      body: JSON.stringify(input),
      signal,
    });
  },
  updateMedia(id: string, input: AdminMediaInput, signal?: AbortSignal) {
    return withAdminSession<AdminMedia>(
      `/admin/media/${encodeURIComponent(id)}`,
      { method: "PUT", body: JSON.stringify(input), signal },
    );
  },
  publishMedia(id: string, revision: number, signal?: AbortSignal) {
    return withAdminSession<AdminMedia>(
      `/admin/media/${encodeURIComponent(id)}/publish`,
      { method: "POST", body: JSON.stringify({ revision }), signal },
    );
  },
  withdrawMedia(id: string, revision: number, signal?: AbortSignal) {
    return withAdminSession<AdminMedia>(
      `/admin/media/${encodeURIComponent(id)}/withdraw`,
      { method: "POST", body: JSON.stringify({ revision }), signal },
    );
  },
  deleteMedia(id: string, revision: number, signal?: AbortSignal) {
    return withAdminSession<void>(
      `/admin/media/${encodeURIComponent(id)}?revision=${revision}`,
      { method: "DELETE", signal },
    );
  },
  feedback(page = 0, size = 20, signal?: AbortSignal) {
    return withAdminSession<AdminFeedbackPage>(
      `/admin/feedback?page=${page}&size=${size}`,
      { signal },
    );
  },
  feedbackDetail(id: string, page = 0, signal?: AbortSignal) {
    return withAdminSession<AdminFeedbackDetail>(
      `/admin/feedback/${encodeURIComponent(id)}?page=${page}&size=50`,
      { signal },
    );
  },
  feedbackAttachment(id: string, signal?: AbortSignal) {
    return withAdminSession<{ dataUrl: string; mimeType: string }>(
      `/admin/feedback/attachments/${encodeURIComponent(id)}`,
      { signal },
    );
  },
  replyToFeedback(id: string, input: AdminFeedbackInput, signal?: AbortSignal) {
    return withAdminSession<AdminFeedbackMessage>(
      `/admin/feedback/${encodeURIComponent(id)}/messages`,
      { method: "POST", body: JSON.stringify(input), signal },
    );
  },
  announcements(page = 0, size = 20, signal?: AbortSignal) {
    const params = new URLSearchParams({
      page: String(page),
      size: String(size),
    });
    return withAdminSession<AdminAnnouncementsPage>(
      `/admin/announcements?${params}`,
      { signal },
    );
  },
  createAnnouncement(input: AdminAnnouncementInput, signal?: AbortSignal) {
    return withAdminSession<AdminAnnouncement>("/admin/announcements", {
      method: "POST",
      body: JSON.stringify(input),
      signal,
    });
  },
  updateAnnouncement(
    id: string,
    input: AdminAnnouncementInput,
    signal?: AbortSignal,
  ) {
    return withAdminSession<AdminAnnouncement>(
      `/admin/announcements/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: JSON.stringify(input),
        signal,
      },
    );
  },
  publishAnnouncement(id: string, signal?: AbortSignal) {
    return withAdminSession<AdminAnnouncement>(
      `/admin/announcements/${encodeURIComponent(id)}/publish`,
      {
        method: "POST",
        signal,
      },
    );
  },
  withdrawAnnouncement(id: string, signal?: AbortSignal) {
    return withAdminSession<AdminAnnouncement>(
      `/admin/announcements/${encodeURIComponent(id)}/withdraw`,
      {
        method: "POST",
        signal,
      },
    );
  },
  overview(days: 7 | 30, signal?: AbortSignal) {
    return withAdminSession<AdminOverview>(`/admin/overview?days=${days}`, {
      signal,
    });
  },
  users(query: AdminUsersQuery = {}, signal?: AbortSignal) {
    const params = new URLSearchParams({
      q: query.q || "",
      verification: query.verification || "all",
      page: String(query.page ?? 0),
      size: String(query.size ?? 20),
    });
    return withAdminSession<AdminUsersPage>(`/admin/users?${params}`, {
      signal,
    });
  },
  grantAdministrator(userId: string, signal?: AbortSignal) {
    return withAdminSession<AdminAccessKeyResult>(
      `/admin/users/${encodeURIComponent(userId)}/administrator`,
      { method: "POST", signal },
    );
  },
  revokeAdministrator(userId: string, signal?: AbortSignal) {
    return withAdminSession<void>(
      `/admin/users/${encodeURIComponent(userId)}/administrator`,
      { method: "DELETE", signal },
    );
  },
};
