export type MomentMediaPolicy = "text" | "mixed" | "image" | "sticker";

export interface MomentMedia {
  type: "image" | "sticker";
  url: string;
  mimeType?: string | null;
  alt?: string | null;
}

export interface MomentComment {
  id: string;
  author: "user" | "ai";
  content: string;
  createdAt: number;
  replyTo?: string | null;
  targetPersonaId?: string | null;
  personaId?: string | null;
  senderName?: string;
  avatar?: string;
}

export interface MomentCommentReply {
  replyTo?: string;
  targetPersonaId?: string;
}

export interface MomentLike {
  author: "user" | "ai";
  personaId: string | null;
  senderName: string;
  avatar: string;
}

export interface MomentPostInput {
  content: string;
  media: MomentMedia[];
  clientRequestId: string;
}

export interface MomentEditInput extends MomentPostInput {
  version: number;
}

export interface MomentPost {
  id: string;
  personaId: string;
  senderName: string;
  avatar: string;
  content: string;
  media: MomentMedia[];
  createdAt: number;
  liked: boolean;
  likeCount: number;
  comments: MomentComment[];
  commentCount: number;
  readAt: number | null;
  mediaStatus: string;
  mediaError: string;
  replyError?: string | null;
  author?: "user" | "ai";
  version?: number;
  revision?: number;
  updatedAt?: number;
  likes?: MomentLike[];
}

export interface MomentConfigInput {
  version: number;
  enabled: boolean;
  dailyLimit: 1 | 2 | 3;
  timezone: string;
  quietStart: string;
  quietEnd: string;
  mediaPolicy: MomentMediaPolicy;
  mediaServerId?: string | null;
  mediaToolName?: string | null;
  mediaArguments?: Record<string, unknown> | null;
}

export interface MomentConfig extends MomentConfigInput {
  personaId: string;
  notificationsEnabled: true;
  nextPublishAt: number;
  lastPublishedAt: number;
  publishedToday: number;
  lastOutcome: string;
  errorMessage: string;
  mediaStatus: string;
}

export interface MomentPage {
  items: MomentPost[];
  nextCursor: string | null;
}

export interface MomentStats {
  postCount: number;
  imageCount: number;
  commentCount: number;
}

export interface MomentNotification {
  id: string;
  postId: string;
  personaId: string;
  senderName: string;
  avatar: string;
  content: string;
  createdAt: number;
  readAt: number | null;
  notificationsEnabled: true;
}

export interface MomentContextMessage {
  role: "user" | "assistant";
  content: string;
  createdAt: number;
}
