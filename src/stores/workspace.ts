import { defineStore } from "pinia";
import { ref, reactive, watch, onScopeDispose } from "vue";
import { activateAccountDatabase, activeAccountId } from "../data/db";
import { repository } from "../data/repositories";
import { credentials } from "../core/security/credentials";
import { validateRecord } from "../data/repositories/validation";
import {
  synchronizePrivateVault,
  resolvePrivateVaultConflict,
} from "../core/account/private-vault";
import {
  authState,
  AuthApiError,
  updateAccountProfile,
} from "../core/auth/session";
import {
  ACCOUNT_PROFILE_FIELDS,
  accountProfileSettings,
  cacheAccountProfile,
  readCachedAccountProfile,
} from "../core/auth/profile";
import {
  uid,
  DEFAULT_BUBBLE_STYLE,
  DEFAULT_LAYOUT_SIZE,
  DEFAULT_USER_SIGNATURE,
  type AiConnection,
  type Persona,
  type Conversation,
  type Space,
  type SpaceMember,
  type Schedule,
  type ScheduleRun,
  type AppSettings,
} from "../data/models";

export const useWorkspaceStore = defineStore("workspace", () => {
  const connections = ref<AiConnection[]>([]);
  const personas = ref<Persona[]>([]);
  const conversations = ref<Conversation[]>([]);
  const conversationPreviews = ref<Record<string, string>>({});
  const spaces = ref<Space[]>([]);
  const members = ref<SpaceMember[]>([]);
  const schedules = ref<Schedule[]>([]);
  const runs = ref<ScheduleRun[]>([]);
  const ready = ref(false);
  const storageError = ref("");
  const cloudSyncError = ref("");
  const cloudSyncing = ref(false);
  const cloudSyncConflict = ref(false);
  const toast = reactive({
    message: "",
    type: "info" as "success" | "error" | "info",
  });
  const settings = ref<AppSettings>({
    theme: "light",
    customThemes: [],
    activeCustomThemeId: "",
    layoutSize: DEFAULT_LAYOUT_SIZE,
    bubbleStyle: DEFAULT_BUBBLE_STYLE,
    userAvatar: "",
    userCover: "",
    userName: "我",
    userSignature: DEFAULT_USER_SIGNATURE,
    historyEnabled: true,
    enterToSend: true,
    cancelWhenHidden: false,
    replySpeed: "natural",
  });
  let toastTimer: ReturnType<typeof setTimeout>;
  let settingsMutation: Promise<void> = Promise.resolve();
  let displayedAccountId: string | undefined;
  let loadedAccountId: string | undefined;
  let accountActivation: Promise<void> | undefined;
  let cloudOperation: Promise<void> | undefined;
  let cloudOperationAccount: ReturnType<typeof currentAccount>;
  let refreshSequence = 0;
  let conversationReadRevision = 0;
  let conversationPetRevision = 0;
  const conversationPetChanges = new Map<
    string,
    { revision: number; enabled: boolean }
  >();
  const conversationReads = new Map<
    string,
    { revision: number; readThrough: number; unreadRevision: number }
  >();

  function currentAccount() {
    return authState.status === "authenticated" && authState.user?.id
      ? { id: authState.user.id, token: authState.accessToken }
      : undefined;
  }
  function assertAccount(account: ReturnType<typeof currentAccount>) {
    const current = currentAccount();
    if (account?.id !== current?.id || account?.token !== current?.token)
      throw new AuthApiError(
        "账号已切换，请在当前账号重新保存资料。",
        "SESSION_CHANGED",
      );
  }
  function applyAccountProfile() {
    const user = authState.user;
    if (authState.status === "authenticated" && user?.id) {
      if (authState.locallyRestored) {
        settings.value = {
          ...settings.value,
          userName: user.displayName || user.username,
        };
      } else {
        settings.value = { ...settings.value, ...accountProfileSettings(user) };
      }
      displayedAccountId = user.id;
    } else if (displayedAccountId) {
      settings.value = {
        ...settings.value,
        userName: "我",
        userAvatar: "",
        userSignature: "",
        userCover: "",
      };
      displayedAccountId = undefined;
    }
  }
  function clearAccountView() {
    refreshSequence++;
    conversationReadRevision = 0;
    conversationReads.clear();
    conversationPetRevision = 0;
    conversationPetChanges.clear();
    connections.value = [];
    personas.value = [];
    conversations.value = [];
    conversationPreviews.value = {};
    spaces.value = [];
    members.value = [];
    schedules.value = [];
    runs.value = [];
    displayedAccountId = undefined;
    cloudSyncError.value = "";
    cloudSyncing.value = false;
    cloudSyncConflict.value = false;
  }

  /**
   * Switch the local database before any view reads business data. The first
   * account inherits the pre-account workspace; every later account starts in
   * its own database, including its own credential table.
   */
  async function activateAccount(accountId?: string) {
    if (!accountId) return;
    if (loadedAccountId === accountId && ready.value) return;
    if (accountActivation) await accountActivation.catch(() => undefined);
    if (loadedAccountId === accountId && ready.value) return;
    accountActivation = (async () => {
      credentials.lock();
      ready.value = false;
      storageError.value = "";
      // Clear the previous account's rows before touching the next database,
      // so a failed switch can never leave another account's data on screen.
      clearAccountView();
      try {
        await activateAccountDatabase(accountId);
        loadedAccountId = accountId;
        await init();
      } catch (cause) {
        storageError.value =
          cause instanceof Error ? cause.message : "无法打开账号数据。";
        ready.value = true;
        throw cause;
      }
    })().finally(() => {
      accountActivation = undefined;
    });
    await accountActivation;
  }

  watch(
    () => [authState.status, authState.user?.id, authState.locallyRestored],
    ([status, accountId, locallyRestored], previous) => {
      applyAccountProfile();
      if (status !== "authenticated") {
        cloudSyncError.value = "";
        cloudSyncing.value = false;
        cloudSyncConflict.value = false;
      }
      if (status === "authenticated" && typeof accountId === "string")
        void activateAccount(accountId).catch(() => undefined);
      if (
        previous?.[2] === true &&
        locallyRestored === false &&
        ready.value &&
        status === "authenticated" &&
        activeAccountId() === accountId
      )
        void syncAccountProfile().catch(() => undefined);
    },
    { immediate: true, flush: "sync" },
  );

  async function syncAccountProfile() {
    const account = currentAccount();
    const user = authState.user;
    if (!account || !user || authState.locallyRestored) return;
    applyAccountProfile();
    await cacheAccountProfile(user);
    assertAccount(account);
  }

  function runCloudOperation(operation: () => Promise<void>) {
    const account = currentAccount();
    if (!account || !ready.value) return Promise.resolve();
    if (
      cloudOperation &&
      cloudOperationAccount?.id === account.id &&
      cloudOperationAccount.token === account.token
    )
      return cloudOperation;
    cloudSyncing.value = true;
    cloudSyncError.value = "";
    cloudSyncConflict.value = false;
    cloudOperationAccount = account;
    const pending = Promise.resolve().then(async () => {
      try {
        await operation();
        assertAccount(account);
        await refresh();
        assertAccount(account);
      } catch (cause) {
        if (
          currentAccount()?.id === account.id &&
          currentAccount()?.token === account.token
        ) {
          cloudSyncError.value =
            cause instanceof Error
              ? cause.message
              : "账号数据同步失败，请重试。";
          cloudSyncConflict.value =
            (cause instanceof AuthApiError &&
              cause.code === "VAULT_CONFLICT") ||
            cloudSyncError.value.includes("冲突");
        }
        throw cause;
      }
    });
    cloudOperation = pending;
    void pending.then(
      () => {
        if (cloudOperation === pending) {
          cloudOperation = undefined;
          cloudOperationAccount = undefined;
          cloudSyncing.value = false;
        }
      },
      () => {
        if (cloudOperation === pending) {
          cloudOperation = undefined;
          cloudOperationAccount = undefined;
          cloudSyncing.value = false;
        }
      },
    );
    return pending;
  }
  function syncPrivateData() {
    return runCloudOperation(synchronizePrivateVault);
  }
  function resolveCloudConflict(preference: "local" | "cloud") {
    return runCloudOperation(() => resolvePrivateVaultConflict(preference));
  }
  const retryCloudSync = () => {
    if (!storageError.value) void syncPrivateData().catch(() => undefined);
  };
  if (typeof window !== "undefined") {
    window.addEventListener("online", retryCloudSync);
    onScopeDispose(() => window.removeEventListener("online", retryCloudSync));
  }

  function notify(
    message: string,
    type: "success" | "error" | "info" = "info",
  ) {
    toast.message = message;
    toast.type = type;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.message = "";
    }, 4800);
  }
  async function refresh() {
    const account = currentAccount();
    const sequence = ++refreshSequence;
    const readRevision = conversationReadRevision;
    const petRevision = conversationPetRevision;
    try {
      const data = await repository.all();
      assertAccount(account);
      const previews = await repository.conversationPreviews(
        data.conversations.map((conversation) => conversation.id),
      );
      assertAccount(account);
      const [preferences, cachedProfile] = await Promise.all([
        repository.getSettings(),
        authState.locallyRestored && account
          ? readCachedAccountProfile(account.id)
          : undefined,
      ]);
      assertAccount(account);
      if (sequence !== refreshSequence) return;
      // A refresh may have read its snapshot before the open chat was read.
      for (const conversation of data.conversations) {
        // A background refresh can finish after the switch has been saved.
        // Do not restore the old snapshot and bring a closed pet back.
        const petChange = conversationPetChanges.get(conversation.id);
        if (petChange && petChange.revision > petRevision)
          conversation.chatPetEnabled = petChange.enabled;
        const receipt = conversationReads.get(conversation.id);
        if (
          receipt &&
          receipt.revision > readRevision &&
          (conversation.unreadRevision ?? 0) <= receipt.unreadRevision &&
          conversation.lastMessageAt <= receipt.readThrough
        )
          conversation.unread = false;
      }
      connections.value = data.connections;
      personas.value = data.personas;
      conversations.value = data.conversations.sort(
        (a, b) =>
          Number(Boolean(b.pinnedAt)) - Number(Boolean(a.pinnedAt)) ||
          b.lastMessageAt - a.lastMessageAt ||
          a.id.localeCompare(b.id),
      );
      conversationPreviews.value = previews;
      spaces.value = data.spaces;
      members.value = data.members;
      schedules.value = data.schedules;
      runs.value = data.runs.sort((a, b) => b.startedAt - a.startedAt);
      settings.value = { ...preferences, ...cachedProfile };
      applyAccountProfile();
      storageError.value = "";
    } catch (error) {
      assertAccount(account);
      if (sequence !== refreshSequence) return;
      storageError.value =
        error instanceof Error
          ? error.message
          : "本地数据库暂时不可用，请检查浏览器存储权限。";
      throw error;
    }
  }
  async function setConversationPetEnabled(id: string, enabled: boolean) {
    const account = currentAccount();
    const databaseAccount = activeAccountId();
    await repository.setConversationPetEnabled(id, enabled);
    assertAccount(account);
    if (databaseAccount !== activeAccountId()) return;
    conversationPetChanges.set(id, {
      revision: ++conversationPetRevision,
      enabled,
    });
    const conversation = conversations.value.find((item) => item.id === id);
    if (conversation) conversation.chatPetEnabled = enabled;
  }
  async function markConversationRead(
    id: string,
    readThrough: number,
    unreadRevision = 0,
  ) {
    const account = currentAccount();
    const databaseAccount = activeAccountId();
    const accepted = await repository.markConversationRead(
      id,
      readThrough,
      unreadRevision,
    );
    assertAccount(account);
    if (!accepted || databaseAccount !== activeAccountId()) return false;
    conversationReads.set(id, {
      revision: ++conversationReadRevision,
      unreadRevision,
      readThrough: Math.max(
        readThrough,
        conversationReads.get(id)?.readThrough ?? 0,
      ),
    });
    const conversation = conversations.value.find((item) => item.id === id);
    if (
      conversation &&
      (conversation.unreadRevision ?? 0) === unreadRevision &&
      conversation.lastMessageAt <= readThrough
    )
      conversation.unread = false;
    return true;
  }
  async function init() {
    const accountId = authState.user?.id;
    if (accountId && accountId !== loadedAccountId) {
      credentials.lock();
      clearAccountView();
    }
    if (accountId) await activateAccountDatabase(accountId);
    loadedAccountId = accountId;
    try {
      await repository.initialize();
      await refresh();
    } catch (error) {
      storageError.value =
        error instanceof Error ? error.message : "无法打开本地数据。";
    } finally {
      ready.value = true;
    }
    if (!storageError.value && accountId && currentAccount()?.id === accountId)
      void syncPrivateData().catch(() => undefined);
  }
  function setSettings(value: Partial<AppSettings>) {
    const patch = { ...value };
    const account = currentAccount();
    const operation = settingsMutation
      .catch(() => {})
      .then(async () => {
        const hasProfile = ACCOUNT_PROFILE_FIELDS.some((field) =>
          Object.hasOwn(patch, field),
        );
        if (!account || !hasProfile) {
          assertAccount(account);
          await repository.setSettings(patch);
          assertAccount(account);
          settings.value = { ...settings.value, ...patch };
          applyAccountProfile();
          return;
        }

        assertAccount(account);
        // Validate before saving remotely so local rejection cannot follow cloud success.
        validateRecord<AppSettings>("settings", {
          ...settings.value,
          ...patch,
        });
        const user = await updateAccountProfile({
          ...(patch.userName !== undefined
            ? { displayName: patch.userName }
            : {}),
          ...(patch.userAvatar !== undefined
            ? { avatar: patch.userAvatar }
            : {}),
          ...(patch.userSignature !== undefined
            ? { bio: patch.userSignature }
            : {}),
          ...(patch.userCover !== undefined ? { cover: patch.userCover } : {}),
        });
        assertAccount(account);
        await cacheAccountProfile(user);
        assertAccount(account);
        const preferences = { ...patch };
        for (const field of ACCOUNT_PROFILE_FIELDS) delete preferences[field];
        if (Object.keys(preferences).length) {
          await repository.setSettings(preferences);
          assertAccount(account);
        }
        settings.value = {
          ...settings.value,
          ...preferences,
          ...accountProfileSettings(user),
        };
        displayedAccountId = account.id;
      });
    settingsMutation = operation;
    return operation;
  }
  async function createChat(personaId: string, chatBackground?: string) {
    const persona = personas.value.find((p) => p.id === personaId);
    if (!persona) throw new Error("请先创建一位 AI 伙伴。");
    const conversation: Conversation = {
      id: uid(),
      kind: "private",
      title: `与${persona.name}的对话`,
      personaId,
      createdAt: Date.now(),
      lastMessageAt: Date.now(),
      ...(chatBackground !== undefined ? { chatBackground } : {}),
    };
    const canonical = await repository.createConversation(conversation);
    await refresh();
    return canonical;
  }
  async function createGroupChat(spaceId: string, chatBackground?: string) {
    const space = spaces.value.find((s) => s.id === spaceId);
    if (!space) throw new Error("这个空间已不存在。");
    const conversation: Conversation = {
      id: uid(),
      kind: "group",
      title: space.name,
      spaceId,
      createdAt: Date.now(),
      lastMessageAt: Date.now(),
      ...(chatBackground !== undefined ? { chatBackground } : {}),
    };
    const canonical = await repository.createConversation(conversation);
    await refresh();
    return canonical;
  }
  return {
    connections,
    personas,
    conversations,
    conversationPreviews,
    spaces,
    members,
    schedules,
    runs,
    ready,
    storageError,
    cloudSyncError,
    cloudSyncing,
    cloudSyncConflict,
    settings,
    toast,
    notify,
    refresh,
    setConversationPetEnabled,
    markConversationRead,
    init,
    activateAccount,
    setSettings,
    syncAccountProfile,
    syncPrivateData,
    resolveCloudConflict,
    createChat,
    createGroupChat,
  };
});
