import Dexie, { type Table } from "dexie";
import type {
  AiConnection,
  CredentialRecord,
  Persona,
  Conversation,
  Space,
  SpaceMember,
  Message,
  Schedule,
  ScheduleRun,
  Setting,
  MediaRecord,
  Sticker,
} from "../models";

export class StellaDatabase extends Dexie {
  ai_connections!: Table<AiConnection, string>;
  credentials!: Table<CredentialRecord, string>;
  personas!: Table<Persona, string>;
  conversations!: Table<Conversation, string>;
  spaces!: Table<Space, string>;
  space_members!: Table<SpaceMember, [string, string]>;
  messages!: Table<Message, string>;
  schedules!: Table<Schedule, string>;
  schedule_runs!: Table<ScheduleRun, string>;
  settings!: Table<Setting, string>;
  media!: Table<MediaRecord, string>;
  stickers!: Table<Sticker, string>;

  constructor(name = "stellatalk") {
    super(name);
    this.version(1).stores({
      ai_connections: "id",
      credentials: "id",
      personas: "id, connectionId",
      conversations: "id, lastMessageAt",
      spaces: "id",
      space_members: "[spaceId+personaId], spaceId",
      messages: "id, [conversationId+createdAt]",
      schedules: "id, nextRunAt",
      schedule_runs: "id, &[scheduleId+scheduledFor]",
      settings: "key",
    });
    this.version(2)
      .stores({
        conversations: "id, lastMessageAt, personaId, spaceId",
        space_members: "[spaceId+personaId], spaceId, personaId",
        messages:
          "id, [conversationId+createdAt], conversationId, senderPersonaId, status",
        schedules: "id, nextRunAt, [targetType+targetId]",
        schedule_runs:
          "id, &[scheduleId+scheduledFor], scheduleId, conversationId, status, leaseExpiresAt",
      })
      .upgrade(async (transaction) => {
        // 为旧版会话补充可排序的最近活动时间。
        await transaction
          .table("conversations")
          .toCollection()
          .modify((conversation) => {
            if (!Number.isFinite(conversation.lastMessageAt))
              conversation.lastMessageAt = conversation.createdAt;
          });
      });
    this.version(3).stores({
      messages:
        "id, [conversationId+createdAt], [conversationId+createdAt+id], conversationId, senderPersonaId, status",
    });
    this.version(4).stores({
      media: "id, sha256, createdAt, mimeType",
      stickers: "id, mediaId, createdAt, lastUsedAt",
    });
  }
}

export const db = new StellaDatabase();
