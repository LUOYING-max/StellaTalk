import { defineStore } from "pinia";
import { ref, reactive } from "vue";
import { repository } from "../data/repositories";
import {
  uid,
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
  const toast = reactive({
    message: "",
    type: "info" as "success" | "error" | "info",
  });
  const settings = ref<AppSettings>({
    theme: "light",
    layoutSize: DEFAULT_LAYOUT_SIZE,
    userAvatar: "",
    userCover: "",
    userName: "我",
    userSignature: DEFAULT_USER_SIGNATURE,
    historyEnabled: true,
    enterToSend: true,
    cancelWhenHidden: false,
  });
  let toastTimer: ReturnType<typeof setTimeout>;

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
    try {
      const data = await repository.all();
      const previews = await repository.conversationPreviews(
        data.conversations.map((conversation) => conversation.id),
      );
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
      settings.value = await repository.getSettings();
      storageError.value = "";
    } catch (error) {
      storageError.value =
        error instanceof Error
          ? error.message
          : "本地数据库暂时不可用，请检查浏览器存储权限。";
      throw error;
    }
  }
  async function init() {
    try {
      await repository.initialize();
      await refresh();
    } catch (error) {
      storageError.value =
        error instanceof Error ? error.message : "无法打开本地数据。";
    } finally {
      ready.value = true;
    }
  }
  async function setSettings(value: Partial<AppSettings>) {
    await repository.setSettings(value);
    settings.value = { ...settings.value, ...value };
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
    settings,
    toast,
    notify,
    refresh,
    init,
    setSettings,
    createChat,
    createGroupChat,
  };
});
