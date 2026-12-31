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
  dailyReminder?: boolean;
  sponsorship?: boolean;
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
  dailyReminder?: boolean;
  sponsorship?: boolean;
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

export type AdminMediaKind = "image" | "sticker";
export type AdminMediaStatus = "draft" | "published" | "withdrawn";
export interface AdminMedia {
  id: string;
  packId: string;
  kind: AdminMediaKind;
  name: string;
  category: string;
  tags: string[];
  status: AdminMediaStatus;
  revision: number;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  sha256: string;
  createdAt: string;
  updatedAt: string;
  url: string | null;
}
export interface AdminMediaPage {
  items: AdminMedia[];
  total: number;
  page: number;
  size: number;
}
export interface AdminMediaQuery {
  packId?: string;
  kind?: AdminMediaKind | "";
  status?: AdminMediaStatus | "";
  q?: string;
  page?: number;
  size?: number;
}
export interface AdminMediaInput {
  packId: string;
  kind: AdminMediaKind;
  name: string;
  category: string;
  tags: string[];
  dataUrl?: string;
  revision?: number;
}
export interface AdminMediaPack {
  id: string;
  name: string;
  imageCount: number;
  stickerCount: number;
}

export interface AdminBuiltinMedia {
  id: string;
  packId: string;
  kind: AdminMediaKind;
  name: string;
  category: string;
  tags: string[];
  hidden: boolean;
  revision: number;
  url: string;
  width: number;
  height: number;
  byteSize: number;
}
export interface AdminBuiltinMediaPage {
  items: AdminBuiltinMedia[];
  total: number;
  page: number;
  size: number;
}
export interface AdminBuiltinMediaInput {
  name: string;
  category: string;
  tags: string[];
  dataUrl?: string;
  revision: number;
}
export interface AdminPet {
  id: string;
  source?: "builtin" | "uploaded";
  layout?: "single" | "atlas";
  name: string;
  status: AdminMediaStatus;
  revision: number;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  sha256: string;
  createdAt: string;
  updatedAt: string;
  imageUrl: string | null;
}
export interface AdminPetPage {
  items: AdminPet[];
  total: number;
  page: number;
  size: number;
}
export interface AdminPetInput {
  name: string;
  layout?: "single" | "atlas";
  dataUrl?: string;
  revision?: number;
}
