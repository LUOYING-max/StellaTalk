export type AdminRole = "admin" | "super_admin";

export type {
  FeedbackDetail as AdminFeedbackDetail,
  FeedbackInput as AdminFeedbackInput,
  FeedbackMessage as AdminFeedbackMessage,
  FeedbackPage as AdminFeedbackPage,
  FeedbackThread as AdminFeedbackThread,
} from "../core/feedback/types";

export interface AdminIdentity {
  id: string;
  username: string;
  displayName: string;
  role: AdminRole;
}

export interface AdminRuntime {
  status: string;
  version: string;
  startedAt: string;
  uptimeSeconds: number;
}

export interface AdminOverview {
  generatedAt: string;
  timezone: string;
  totalUsers: number;
  newUsersToday: number;
  activeUsersToday: number;
  activeUsers7d: number;
  activeUsers30d: number;
  verifiedUsers: number;
  pendingVerificationUsers: number;
  activeSessions: number;
  series: { date: string; registered: number; active: number }[];
  runtime: AdminRuntime;
}

export interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
  createdAt: string;
  lastActiveAt: string | null;
  role: "user" | AdminRole;
}

export interface AdminAccessKeyResult {
  accessKey: string;
  administrator: AdminIdentity;
}

export interface AdminUsersPage {
  items: AdminUser[];
  total: number;
  page: number;
  size: number;
  totalPages: number;
}

export interface AdminAnnouncement {
  id: string;
  title: string;
  content: string;
  level: "info" | "important";
  actionLabel: string | null;
  actionUrl: string | null;
  published: boolean;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminAnnouncementsPage {
  items: AdminAnnouncement[];
  total: number;
  page: number;
  size: number;
  totalPages: number;
}

export interface AdminAnnouncementInput {
  title: string;
  content: string;
  level: "info" | "important";
  actionLabel: string | null;
  actionUrl: string | null;
}

export interface AdminUsersQuery {
  q?: string;
  verification?: "all" | "verified" | "pending";
  page?: number;
  size?: number;
}

export interface AdminUnlockResult {
  accessToken?: string;
  refreshToken?: string;
  grantToken: string;
  expiresAt: string;
  administrator: AdminIdentity;
}

export interface AdminSessionRecord {
  refreshToken?: string;
  accessToken: string;
  grantToken: string;
  expiresAt: string;
  ownsAuthSession: boolean;
  returnPath?: string;
}
