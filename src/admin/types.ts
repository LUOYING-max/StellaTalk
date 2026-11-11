export interface AdminIdentity {
  id: string;
  username: string;
  displayName: string;
  role: "super_admin";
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
}

export interface AdminUsersPage {
  items: AdminUser[];
  total: number;
  page: number;
  size: number;
  totalPages: number;
}

export interface AdminUsersQuery {
  q?: string;
  verification?: "all" | "verified" | "pending";
  page?: number;
  size?: number;
}

export interface AdminUnlockResult {
  grantToken: string;
  expiresAt: string;
  administrator: AdminIdentity;
}

export interface AdminSessionRecord {
  accessToken: string;
  grantToken: string;
  expiresAt: string;
  ownsAuthSession: boolean;
  returnPath?: string;
}
