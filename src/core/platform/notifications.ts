import { Capacitor, type PermissionState } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import type { Router } from "vue-router";

export type SystemNotificationPermission =
  NotificationPermission | "unsupported";

const taskChannelId = "stellatalk-task-results";
let openConversation: ((id: string) => void) | undefined;

export function installTaskNotificationNavigation(router: Router): () => void {
  let disposed = false;
  const navigate = (id: string) => {
    if (!disposed && id) void router.push(`/chats/${encodeURIComponent(id)}`);
  };
  openConversation = navigate;
  const listener = Capacitor.isNativePlatform()
    ? LocalNotifications.addListener(
        "localNotificationActionPerformed",
        (event) => {
          const id: unknown = event.notification.extra?.conversationId;
          if (typeof id === "string") navigate(id);
        },
      ).catch(() => undefined)
    : undefined;
  return () => {
    disposed = true;
    if (openConversation === navigate) openConversation = undefined;
    void listener?.then((handle) => handle?.remove()).catch(() => {});
  };
}

function normalizePermission(state: PermissionState): NotificationPermission {
  return state === "granted" || state === "denied" ? state : "default";
}

export async function getSystemNotificationPermission(): Promise<SystemNotificationPermission> {
  try {
    if (Capacitor.isNativePlatform())
      return normalizePermission(
        (await LocalNotifications.checkPermissions()).display,
      );
    return typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission;
  } catch {
    return "unsupported";
  }
}

export async function requestSystemNotificationPermission(): Promise<SystemNotificationPermission> {
  try {
    if (Capacitor.isNativePlatform()) {
      const current = await LocalNotifications.checkPermissions();
      if (current.display === "granted") return "granted";
      return normalizePermission(
        (await LocalNotifications.requestPermissions()).display,
      );
    }
    return typeof Notification === "undefined"
      ? "unsupported"
      : await Notification.requestPermission();
  } catch {
    return "unsupported";
  }
}

function notificationId(runId: string): number {
  let hash = 2166136261;
  for (let index = 0; index < runId.length; index++)
    hash = Math.imul(hash ^ runId.charCodeAt(index), 16777619);
  return hash & 0x7fffffff || 1;
}

/** 完成后即时提醒；不预排系统闹钟，也不申请后台执行权限。 */
export async function showTaskCompletionNotification(
  taskName: string,
  runId: string,
  conversationId?: string,
): Promise<boolean> {
  try {
    if ((await getSystemNotificationPermission()) !== "granted") return false;
    const title = "星语庭 · 任务完成";
    const body = `「${taskName}」已完成，点击查看对话。`;
    if (Capacitor.isNativePlatform()) {
      const android = Capacitor.getPlatform() === "android";
      if (android)
        await LocalNotifications.createChannel({
          id: taskChannelId,
          name: "任务完成提醒",
          importance: 3,
          visibility: 0,
        });
      await LocalNotifications.schedule({
        notifications: [
          {
            id: notificationId(runId),
            title,
            body,
            ...(conversationId ? { extra: { conversationId } } : {}),
            ...(android ? { channelId: taskChannelId } : {}),
          },
        ],
      });
    } else {
      const notification = new Notification(title, { body, tag: runId });
      notification.onclick = () => {
        window.focus();
        if (conversationId) openConversation?.(conversationId);
        notification.close();
      };
    }
    return true;
  } catch {
    // 提醒失败不会把已成功的任务标记为失败。
    return false;
  }
}
