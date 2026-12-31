import {
  Capacitor,
  registerPlugin,
  type PermissionState,
  type PluginListenerHandle,
} from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import type { Router } from "vue-router";
import { authState } from "../auth/session";
import { validateAvatar } from "../media/avatar";
import {
  backgroundNotificationGuard,
  installApplicationVisibility,
} from "./app-visibility";

export type SystemNotificationPermission =
  NotificationPermission | "unsupported";

export interface TaskNotificationStatus {
  permission: SystemNotificationPermission;
  headsUpEnabled?: boolean;
}

export interface TaskNotificationPreview {
  senderName?: string;
  content?: string;
  avatar?: string;
  conversationTitle?: string;
}

interface TaskNotificationAction {
  conversationId?: string;
  momentId?: string;
  showTasks?: boolean;
}

interface TaskNotificationsPlugin {
  getStatus(): Promise<{ enabled: boolean; headsUpEnabled?: boolean }>;
  sendMessage(options: {
    id: number;
    title: string;
    body: string;
    conversationId?: string;
    momentId?: string;
    momentAccountId?: string;
    senderName?: string;
    avatar?: string;
    conversationTitle?: string;
    testOnly?: boolean;
  }): Promise<{ shown: boolean }>;
  openSettings(): Promise<{ opened: boolean }>;
  getLaunchConversation(): Promise<TaskNotificationAction>;
  addListener(
    event: "messageActionPerformed",
    listener: (event: TaskNotificationAction) => void,
  ): Promise<PluginListenerHandle>;
}

const TaskNotifications =
  registerPlugin<TaskNotificationsPlugin>("TaskNotifications");
let openConversation: ((id: string) => void) | undefined;
let openMoment: ((id: string) => void) | undefined;

function isAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export function installTaskNotificationNavigation(router: Router): () => void {
  const stopVisibility = installApplicationVisibility();
  let disposed = false;
  const navigateTo = (path: string) => {
    if (disposed) return;
    // A cold-start tap can arrive before the router finishes its initial route.
    void router
      .isReady()
      .then(() => {
        if (!disposed) return router.push(path);
      })
      .catch(() => {});
  };
  const navigate = (id: string) => {
    if (id) navigateTo(`/chats/${encodeURIComponent(id)}`);
  };
  const navigateMoment = (id: string) => {
    if (id && id.length <= 300)
      navigateTo(`/moments/${encodeURIComponent(id)}`);
  };
  const navigateAction = (event: TaskNotificationAction) => {
    if (event.showTasks === true) navigateTo("/tasks");
    else if (typeof event.momentId === "string") navigateMoment(event.momentId);
    else if (typeof event.conversationId === "string")
      navigate(event.conversationId);
  };
  openConversation = navigate;
  openMoment = navigateMoment;
  const listener = Capacitor.isNativePlatform()
    ? LocalNotifications.addListener(
        "localNotificationActionPerformed",
        (event) => {
          navigateAction(event.notification.extra ?? {});
        },
      ).catch(() => undefined)
    : undefined;
  const androidListener = isAndroid()
    ? TaskNotifications.addListener(
        "messageActionPerformed",
        navigateAction,
      ).catch(() => undefined)
    : undefined;
  if (androidListener)
    void androidListener
      .then((handle) => {
        if (!disposed && handle)
          return TaskNotifications.getLaunchConversation();
      })
      .then((event) => {
        if (event) navigateAction(event);
      })
      .catch(() => {});
  return () => {
    stopVisibility();
    disposed = true;
    if (openConversation === navigate) openConversation = undefined;
    if (openMoment === navigateMoment) openMoment = undefined;
    void listener?.then((handle) => handle?.remove()).catch(() => {});
    void androidListener?.then((handle) => handle?.remove()).catch(() => {});
  };
}

function normalizePermission(state: PermissionState): NotificationPermission {
  return state === "granted" || state === "denied" ? state : "default";
}

async function nativePermission(
  state: PermissionState,
): Promise<NotificationPermission> {
  const permission = normalizePermission(state);
  if (permission !== "granted" || !isAndroid()) return permission;
  return (await TaskNotifications.getStatus()).enabled ? "granted" : "denied";
}

export async function getSystemNotificationPermission(): Promise<SystemNotificationPermission> {
  try {
    if (Capacitor.isNativePlatform())
      return await nativePermission(
        (await LocalNotifications.checkPermissions()).display,
      );
    return typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission;
  } catch {
    return "unsupported";
  }
}

/** Notification permission alone does not mean the Android channel can show a banner. */
export async function getTaskNotificationStatus(): Promise<TaskNotificationStatus> {
  const permission = await getSystemNotificationPermission();
  if (!isAndroid() || permission !== "granted") return { permission };
  try {
    const status = await TaskNotifications.getStatus();
    return {
      permission: status.enabled ? permission : "denied",
      ...(typeof status.headsUpEnabled === "boolean"
        ? { headsUpEnabled: status.enabled && status.headsUpEnabled }
        : {}),
    };
  } catch {
    return { permission };
  }
}

export async function requestSystemNotificationPermission(): Promise<SystemNotificationPermission> {
  try {
    if (Capacitor.isNativePlatform()) {
      if ((await getSystemNotificationPermission()) === "granted")
        return "granted";
      return await nativePermission(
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

export function systemNotificationId(runId: string): number {
  let hash = 2166136261;
  for (let index = 0; index < runId.length; index++)
    hash = Math.imul(hash ^ runId.charCodeAt(index), 16777619);
  return hash & 0x7fffffff || 1;
}

function previewText(value: string | undefined, limit: number): string {
  const normalized = (value ?? "")
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const characters = Array.from(normalized);
  return characters.length > limit
    ? `${characters.slice(0, limit - 1).join("")}…`
    : normalized;
}

function inlineAvatar(avatar: string | undefined): string | undefined {
  return avatar &&
    avatar.length <= 2_800_000 &&
    /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\r\n]+$/.test(avatar)
    ? avatar
    : undefined;
}

function notificationAvatar(avatar: string | undefined): string | undefined {
  const image = inlineAvatar(avatar);
  if (image) return image;
  if (!avatar || !validateAvatar(avatar)) return undefined;
  return previewText(avatar, 16) || undefined;
}

/** 即时聊天提醒；不预排系统闹钟，也不申请后台执行权限。 */
export async function showTaskCompletionNotification(
  taskName: string,
  runId: string,
  conversationId?: string,
  preview?: TaskNotificationPreview,
  canShow: () => boolean = () => true,
  testOnly = false,
): Promise<boolean> {
  const userId = authState.user?.id;
  const token = authState.accessToken;
  const sameAccount = () =>
    authState.user?.id === userId && authState.accessToken === token;
  const background = backgroundNotificationGuard();
  const allowed = () =>
    sameAccount() && canShow() && (testOnly || background());
  try {
    if (!allowed()) return false;
    if ((await getSystemNotificationPermission()) !== "granted" || !allowed())
      return false;
    const senderName = previewText(preview?.senderName, 80);
    const content = previewText(preview?.content, 1500);
    const conversationTitle = previewText(preview?.conversationTitle, 80);
    const title = senderName || "樱绊 · 任务完成";
    const body =
      content || `「${previewText(taskName, 100)}」已完成，点击查看对话。`;
    const avatar = notificationAvatar(preview?.avatar);
    if (isAndroid())
      return (
        await TaskNotifications.sendMessage({
          id: systemNotificationId(runId),
          title,
          body,
          ...(conversationId ? { conversationId } : {}),
          ...(senderName ? { senderName } : {}),
          ...(avatar ? { avatar } : {}),
          ...(conversationTitle ? { conversationTitle } : {}),
          ...(testOnly ? { testOnly: true } : {}),
        })
      ).shown;
    if (Capacitor.isNativePlatform()) {
      await LocalNotifications.schedule({
        notifications: [
          {
            id: systemNotificationId(runId),
            title,
            body,
            ...(conversationId ? { extra: { conversationId } } : {}),
          },
        ],
      });
    } else {
      const imageAvatar = inlineAvatar(avatar);
      const notification = new Notification(title, {
        body,
        tag: runId,
        ...(imageAvatar ? { icon: imageAvatar } : {}),
      });
      notification.onclick = () => {
        window.focus();
        if (sameAccount() && conversationId) openConversation?.(conversationId);
        notification.close();
      };
    }
    return true;
  } catch {
    // 提醒失败不会把已成功的任务标记为失败。
    return false;
  }
}

/** Notify only the captured signed-in account; permission is requested by UI gestures. */
export async function showMomentNotification(
  postId: string,
  preview: Pick<TaskNotificationPreview, "senderName" | "content" | "avatar">,
): Promise<boolean> {
  const userId = authState.user?.id;
  const token = authState.accessToken;
  const background = backgroundNotificationGuard();
  const sameAccount = () =>
    authState.status === "authenticated" &&
    !!userId &&
    !!token &&
    authState.user?.id === userId &&
    authState.accessToken === token;
  const current = () => sameAccount() && background();
  if (!current() || !postId || postId.length > 300) return false;
  try {
    if ((await getSystemNotificationPermission()) !== "granted" || !current())
      return false;
    const senderName = previewText(preview.senderName, 80) || "AI 伙伴";
    const title = `${senderName} 发布了新动态`;
    const body = previewText(preview.content, 1500) || "点击查看动态。";
    const avatar = notificationAvatar(preview.avatar);
    const key = `moments:${userId}:${postId}`;
    const id = systemNotificationId(key);
    if (isAndroid())
      return (
        await TaskNotifications.sendMessage({
          id,
          title,
          body,
          momentId: postId,
          momentAccountId: userId,
          senderName,
          ...(avatar ? { avatar } : {}),
        })
      ).shown;
    if (Capacitor.isNativePlatform()) {
      await LocalNotifications.schedule({
        notifications: [{ id, title, body, extra: { momentId: postId } }],
      });
    } else {
      const icon = inlineAvatar(avatar);
      const notification = new Notification(title, {
        body,
        tag: key,
        ...(icon ? { icon } : {}),
      });
      notification.onclick = () => {
        window.focus();
        if (sameAccount()) openMoment?.(postId);
        notification.close();
      };
    }
    return true;
  } catch {
    // A failed delivery stays pending so the inbox can retry it later.
    return false;
  }
}

export async function showTaskTestNotification(
  preview?: TaskNotificationPreview,
): Promise<boolean> {
  return showTaskCompletionNotification(
    "通知测试",
    `notification-test-${Date.now()}-${Math.random()}`,
    undefined,
    {
      ...preview,
      senderName: previewText(preview?.senderName, 80) || "樱绊",
      content:
        previewText(preview?.content, 1500) || "这是一条聊天横幅测试消息。",
    },
    undefined,
    true,
  );
}

export async function openTaskNotificationSettings(): Promise<boolean> {
  try {
    return isAndroid() && (await TaskNotifications.openSettings()).opened;
  } catch {
    return false;
  }
}
