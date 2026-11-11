import { withAdminSession } from "./session";
import type { AdminOverview, AdminUsersPage, AdminUsersQuery } from "./types";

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
};
