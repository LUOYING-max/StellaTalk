import { withAdminSession } from "./session";
import type {
  AdminAccessKeyResult,
  AdminOverview,
  AdminUsersPage,
  AdminUsersQuery,
} from "./types";

export const adminApi = {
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
