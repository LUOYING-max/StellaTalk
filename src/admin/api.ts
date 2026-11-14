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
  AdminOverview,
  AdminUsersPage,
  AdminUsersQuery,
} from "./types";

export const adminApi = {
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
