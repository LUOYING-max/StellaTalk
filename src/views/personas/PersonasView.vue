<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  Download,
  Upload,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  UsersRound,
  Images,
  Smile,
  BookOpen,
  FolderInput,
  FileOutput,
} from "lucide-vue-next";
import { ElMessageBox } from "element-plus";
import AppDialog from "../../components/AppDialog.vue";
import AppSelect from "../../components/AppSelect.vue";
import UserAvatar from "../../components/UserAvatar.vue";
import AvatarCropper from "../../components/AvatarCropper.vue";
import {
  isAvatarCropCancelled,
  useAvatarCropper,
} from "../../composables/useAvatarCropper";
import AgentCapabilities from "../../components/AgentCapabilities.vue";
import DailyMemorySettings from "../../components/DailyMemorySettings.vue";
import { dailyMemoryRuntime } from "../../core/memory/daily";
import MemoryDocumentImportHelp from "../../components/MemoryDocumentImportHelp.vue";
import OcTagLibrary from "../../components/OcTagLibrary.vue";
import PersonalityPresetPicker from "../../components/PersonalityPresetPicker.vue";
import { getOcTag } from "../../data/oc-tags";
import {
  selectedOcTagIds,
  stripOcTagBlock,
  updateOcTagSelection,
} from "../../core/personas/oc-tag-prompt";
import {
  createDefaultAgentConfiguration,
  resolveAgentConfiguration,
} from "../../core/agent/configuration";
import { prepareAvatar, validateAvatar } from "../../core/media/avatar";
import { createDefaultIdentity } from "../../core/media/identity";
import { useWorkspaceStore } from "../../stores/workspace";
import { validateRecord } from "../../data/repositories/validation";
import {
  saveCloudPersona,
  deleteCloudPersona,
} from "../../core/account/private-vault";
import { authState, AuthApiError } from "../../core/auth/session";
import { uid, type Persona } from "../../data/models";
import { db } from "../../data/db";
import { withRuntimeJob } from "../../core/security/runtime";
import {
  memoryEditorText,
  mergeDailyMemoryUpdates,
} from "../../core/memory/daily-text";
import {
  presetDescriptions,
  type PersonalityPreset,
} from "../../data/personalities";
import { publishedPersonalities as personalities } from "../../core/catalog";
import { exportTextFile } from "../../core/platform/files";
import { navigateBack } from "../../core/platform/navigation";
import {
  personaEditorReturnPath,
  returnFromEditor,
} from "../../core/platform/editor-return";
import {
  appendMemoryText,
  readMemoryDocument,
} from "../../core/memory/document";
import {
  forgetPersonaEditorDraft,
  rememberPersonaEditorDraft,
  takePersonaEditorDraft,
} from "./personaEditorDraft";
import {
  pendingMcpSelection,
  saveMcpSelection,
  type McpSelectionSave,
} from "./mcpSelectionSave";

const store = useWorkspaceStore();
const router = useRouter();
const route = useRoute();
const editing = ref(false);
const saving = ref(false);
const pending = ref("");
const error = ref("");
function currentAccount() {
  return `${authState.user?.id || ""}:${authState.accessToken || ""}`;
}
function assertAccount(account: string) {
  if (currentAccount() !== account)
    throw new AuthApiError(
      "账号已切换，请在当前账号重新操作。",
      "SESSION_CHANGED",
    );
}
const avatarInput = ref<HTMLInputElement>();
const uploadingAvatar = ref(false);
const {
  avatarCropImage,
  selectAvatarCrop,
  cancelAvatarCrop,
  confirmAvatarCrop,
} = useAvatarCropper();
let avatarUploadVersion = 0;
const memoryInput = ref<HTMLInputElement>();
const importingMemory = ref(false);
const leavingDocument = ref(false);
const previewDocument = ref<"personality" | "memory">("personality");
const documentMenu = ref<HTMLDetailsElement>();
function closeDocumentMenu(restoreFocus = false) {
  const menu = documentMenu.value;
  if (!menu) return;
  menu.open = false;
  if (restoreFocus) menu.querySelector("summary")?.focus();
}
watch(previewDocument, () => closeDocumentMenu());
function previewDocumentKeydown(event: KeyboardEvent) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  previewDocument.value =
    event.key === "Home"
      ? "personality"
      : event.key === "End"
        ? "memory"
        : previewDocument.value === "personality"
          ? "memory"
          : "personality";
  void nextTick(() =>
    document.getElementById(`persona-${previewDocument.value}-tab`)?.focus(),
  );
}
let memoryImportVersion = 0;
let memoryImportController: AbortController | undefined;
function cancelMemoryImport() {
  memoryImportVersion++;
  memoryImportController?.abort();
  memoryImportController = undefined;
}
let dailyRefreshVersion = 0;
let originalMemory = "";
const form = reactive<Persona>(blank());
const mcpSaveStatus = ref<"idle" | "saving" | "saved" | "draft" | "error">(
  "idle",
);
const mcpSaveError = ref("");
let mcpSelectionVersion = 0;
let attemptedMcpTools: string[] = [];
let disposed = false;
let editorReturnPath: string | undefined;
let editorOriginAccount = "";

function applyMcpTools(tools: readonly string[], enable = false) {
  const agent = form.agent || createDefaultAgentConfiguration();
  form.agent = {
    ...agent,
    ...(enable ? { enabled: true, explicitlyDisabled: false } : {}),
    tools: [
      ...agent.tools.filter((tool) => !tool.startsWith("mcp:")),
      ...tools,
    ],
  };
}
function observeMcpSave(id: string, request: McpSelectionSave) {
  const account = currentAccount();
  const version = ++mcpSelectionVersion;
  attemptedMcpTools = [...request.tools];
  mcpSaveStatus.value = "saving";
  mcpSaveError.value = "";
  const currentEditor = () =>
    !disposed &&
    editing.value &&
    form.id === id &&
    version === mcpSelectionVersion &&
    currentAccount() === account;
  void request.promise
    .then((saved) => {
      if (currentAccount() !== account) return;
      const stored = store.personas.find((persona) => persona.id === id);
      if (stored && saved.agent) {
        stored.agent = { ...saved.agent, tools: [...saved.agent.tools] };
        stored.updatedAt = saved.updatedAt;
      }
      if (!currentEditor()) return;
      applyMcpTools(
        saved.agent?.tools.filter((tool) => tool.startsWith("mcp:")) || [],
        saved.agent?.enabled && request.tools.length > 0,
      );
      mcpSaveStatus.value = "saved";
    })
    .catch(async (cause) => {
      if (currentAccount() !== account) return;
      const message = cause instanceof Error ? cause.message : "请稍后重试。";
      if (!currentEditor()) {
        if (!request.superseded && (disposed || !editing.value))
          store.notify(`MCP 选择未保存：${message}`, "error");
        return;
      }
      const saved = await db.personas
        .get(id)
        .catch(() => store.personas.find((persona) => persona.id === id));
      if (!currentEditor()) return;
      applyMcpTools(
        saved?.agent?.tools.filter((tool) => tool.startsWith("mcp:")) || [],
      );
      mcpSaveStatus.value = "error";
      mcpSaveError.value = `MCP 选择保存失败，已恢复上次保存的选择。${message}`;
    });
}
function initializeMcpSave(persona?: Persona) {
  mcpSelectionVersion++;
  mcpSaveStatus.value = "idle";
  mcpSaveError.value = "";
  attemptedMcpTools = [];
  const pending = persona && pendingMcpSelection(persona.id);
  if (pending) {
    applyMcpTools(pending.tools, pending.tools.length > 0);
    observeMcpSave(persona.id, pending);
  }
}
function saveSelectedMcp(tools: string[]) {
  if (saving.value || !editing.value) return;
  attemptedMcpTools = [...tools];
  if (!isExisting.value) {
    mcpSaveStatus.value = "draft";
    mcpSaveError.value = "";
    return;
  }
  observeMcpSave(form.id, saveMcpSelection(form.id, tools));
}
function retryMcpSave() {
  applyMcpTools(attemptedMcpTools);
  saveSelectedMcp([...attemptedMcpTools]);
}
type DocumentDraft = Pick<
  Persona,
  "name" | "description" | "systemPrompt" | "memory" | "temperature"
>;
const documentDraft = reactive<DocumentDraft>({
  name: "",
  description: "",
  systemPrompt: "",
  memory: "",
  temperature: 0.7,
});
const editableMemory = computed({
  get: () => memoryEditorText(documentDraft.memory || ""),
  set: (text: string) => {
    documentDraft.memory = text;
  },
});
const editablePersonality = computed({
  get: () => stripOcTagBlock(documentDraft.systemPrompt),
  set: (text: string) => {
    documentDraft.systemPrompt = updateOcTagSelection(text, [
      ...selectedOcTagIds(documentDraft.systemPrompt),
      ...selectedOcTagIds(text),
    ]);
  },
});
const selectedOcTags = computed({
  get: () => selectedOcTagIds(documentDraft.systemPrompt),
  set: (ids: string[]) => {
    documentDraft.systemPrompt = updateOcTagSelection(
      documentDraft.systemPrompt,
      ids,
    );
  },
});
const personalityTooLong = computed(
  () => documentDraft.systemPrompt.length > 100000,
);
function documentPreviewText(value: string) {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line &&
        !/^(?:#{1,6}|```|~~~|<!--)/.test(line) &&
        !/^[-*_]{3,}$/.test(line),
    )
    .map((line) =>
      line
        .replace(/^(?:[-*+]\s+|\d+[.)、]\s*|>\s*)/, "")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/[*_`]/g, ""),
    )
    .join(" ");
}
const personalityPreview = computed(
  () =>
    documentPreviewText(stripOcTagBlock(form.systemPrompt)) ||
    selectedOcTagIds(form.systemPrompt)
      .map((id) => getOcTag(id)?.name)
      .filter(Boolean)
      .join(" · ") ||
    "写下 TA 的性格与说话方式",
);
const memoryPreview = computed(
  () =>
    documentPreviewText(memoryEditorText(form.memory || "")) ||
    "记录经历、偏好与约定",
);
const activeEditor = computed(() => {
  const editor = route.query.editor;
  return editing.value && (editor === "personality" || editor === "memory")
    ? editor
    : "";
});
const documentSource = computed(() =>
  activeEditor.value ? documentDraft : form,
);
const importTarget = computed(() =>
  (activeEditor.value || previewDocument.value) === "personality"
    ? "systemPrompt"
    : "memory",
);
const importDocumentLabel = computed(() =>
  importTarget.value === "systemPrompt" ? "导入性格" : "导入记忆",
);
const exportDocumentLabel = computed(() =>
  (activeEditor.value || previewDocument.value) === "personality"
    ? "导出性格"
    : "导出记忆",
);
const draftPersonality = computed(() =>
  personalities.value.find(
    (preset) =>
      stripOcTagBlock(documentDraft.systemPrompt).trim() ===
      preset.systemPrompt.trim(),
  ),
);
const personalityPlaceholder = `核心身份\nTA 是谁？你们是什么关系？\n\n性格与日常\nTA 有哪些性格、喜好和习惯？\n\n说话文风\n平时怎么说话？有哪些口头禅？可以写几句示例。\n\n判断与边界\nTA 重视什么？会如何行动？哪些话不会说？\n\n维护\n之后还想补充或调整什么？`;
const personalityInput = ref<HTMLTextAreaElement>();
const selectedPersonality = computed(() =>
  personalities.value.find(
    (preset) =>
      stripOcTagBlock(form.systemPrompt).trim() === preset.systemPrompt.trim(),
  ),
);
function applyPersonality(preset: PersonalityPreset) {
  const source = documentSource.value;
  source.systemPrompt = updateOcTagSelection(
    preset.systemPrompt,
    selectedOcTagIds(source.systemPrompt),
  );
  source.temperature = preset.temperature;
  // Choosing a personality keeps the partner's name and avatar.
  if (
    !source.description.trim() ||
    presetDescriptions.has(source.description.trim()) ||
    personalities.value.some(
      (item) => item.description === source.description.trim(),
    )
  )
    source.description = preset.description;
}
async function applyPersonalityChoice(id: string) {
  if (
    activeEditor.value !== "personality" ||
    saving.value ||
    importingMemory.value ||
    leavingDocument.value
  )
    return;
  if (id === "blank") {
    await clearPersonality();
  } else if (id === "custom") {
    await nextTick();
    personalityInput.value?.focus();
  } else {
    const preset = personalities.value.find((item) => item.id === id);
    if (preset) applyPersonality(preset);
  }
}
async function clearPersonality() {
  const source = documentSource.value;
  const snapshot = {
    id: form.id,
    systemPrompt: source.systemPrompt,
    version: memoryImportVersion,
  };
  try {
    await ElMessageBox.confirm(
      "将清除当前性格，伙伴的名字、头像和长期记忆会保留。",
      "清空性格",
      {
        confirmButtonText: "清空性格",
        cancelButtonText: "保留性格",
        type: "warning",
      },
    );
    if (
      !editing.value ||
      form.id !== snapshot.id ||
      source !== documentSource.value ||
      memoryImportVersion !== snapshot.version ||
      source.systemPrompt !== snapshot.systemPrompt
    )
      return;
    source.systemPrompt = "";
  } catch {
    // Cancelling keeps the current personality and draft unchanged.
  }
}
const selectedConnection = computed(() =>
  store.connections.find((connection) => connection.id === form.connectionId),
);
const connectionOptions = computed(() => [
  { value: "", label: "稍后选择" },
  ...store.connections.map((connection) => ({
    value: connection.id,
    label: `${connection.displayName}${connection.enabled ? "" : "（已停用）"}`,
  })),
]);
const isExisting = computed(() =>
  store.personas.some((persona) => persona.id === form.id),
);
function blank(): Persona {
  const identity = createDefaultIdentity("persona");
  return {
    id: uid(),
    name: identity.name,
    avatar: identity.avatar,
    cover: undefined,
    mediaLibrary: undefined,
    mediaPackId: undefined,
    mediaPackIds: undefined,
    description: "",
    systemPrompt: "",
    memory: "",
    connectionId: "",
    model: "",
    temperature: 0.7,
    memoryEnabled: true,
    narrationEnabled: false,
    agent: createDefaultAgentConfiguration(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}
function open(persona?: Persona) {
  previewDocument.value = "personality";
  cancelAvatarCrop();
  editorOriginAccount = currentAccount();
  editorReturnPath = persona
    ? personaEditorReturnPath(persona.id, route.query, store.conversations)
    : undefined;
  forgetPersonaEditorDraft();
  dailyRefreshVersion++;
  avatarUploadVersion++;
  uploadingAvatar.value = false;
  cancelMemoryImport();
  importingMemory.value = false;
  Object.assign(form, blank(), persona, { memoryEnabled: true });
  delete form.maxOutputTokens;
  originalMemory = persona?.memory || "";
  form.agent = resolveAgentConfiguration(persona?.agent);
  initializeMcpSave(persona);
  if (!persona && store.connections.length === 1) {
    form.connectionId = store.connections[0]!.id;
    form.model = store.connections[0]!.defaultModel;
  }
  error.value = "";
  editing.value = true;
}
function openDocumentEditor(editor: "personality" | "memory") {
  void router.push({
    path: route.path,
    query: { ...route.query, editor, draft: form.id },
    hash: route.hash,
  });
}
async function refreshDailyMemory() {
  const version = ++dailyRefreshVersion;
  const personaId = form.id;
  const account = currentAccount();
  try {
    const current = await db.personas.get(personaId);
    assertAccount(account);
    if (
      version !== dailyRefreshVersion ||
      !editing.value ||
      form.id !== personaId ||
      !current
    )
      return;
    form.memory = mergeDailyMemoryUpdates(
      originalMemory,
      form.memory || "",
      current.memory || "",
    );
    if (activeEditor.value)
      documentDraft.memory = mergeDailyMemoryUpdates(
        originalMemory,
        documentDraft.memory || "",
        current.memory || "",
      );
    // Once new archives are visible in this editing session, deleting them is
    // intentional and a later save must not restore them from the stored copy.
    originalMemory = current.memory || "";
  } catch (cause) {
    if (
      version === dailyRefreshVersion &&
      editing.value &&
      form.id === personaId &&
      currentAccount() === account
    )
      error.value =
        cause instanceof Error ? cause.message : "最新记忆暂时无法读取。";
  }
}
watch(
  () => dailyMemoryRuntime.revision,
  () => {
    if (editing.value && isExisting.value && activeEditor.value === "memory")
      void refreshDailyMemory();
  },
);
async function finishDocumentEditor(commit: boolean) {
  if (
    leavingDocument.value ||
    (commit &&
      (importingMemory.value ||
        (activeEditor.value === "personality" && personalityTooLong.value)))
  )
    return;
  leavingDocument.value = true;
  if (commit) Object.assign(form, documentDraft);
  cancelMemoryImport();
  importingMemory.value = false;
  error.value = "";
  try {
    await navigateBack(router);
  } catch (cause) {
    leavingDocument.value = false;
    error.value = cause instanceof Error ? cause.message : "暂时无法返回。";
  }
}
function close() {
  if (saving.value) return;
  const returnPath =
    editorOriginAccount === currentAccount() &&
    store.personas.some((persona) => persona.id === form.id)
      ? personaEditorReturnPath(
          form.id,
          { returnTo: editorReturnPath },
          store.conversations,
        )
      : undefined;
  editorReturnPath = undefined;
  forgetPersonaEditorDraft();
  mcpSelectionVersion++;
  dailyRefreshVersion++;
  avatarUploadVersion++;
  cancelAvatarCrop();
  uploadingAvatar.value = false;
  cancelMemoryImport();
  importingMemory.value = false;
  editing.value = false;
  error.value = "";
  if (returnPath) {
    void returnFromEditor(router, returnPath);
  } else if (route.query.returnTo || route.query.conversation) {
    const query = { ...route.query };
    delete query.returnTo;
    delete query.conversation;
    void router.replace({ path: route.path, query, hash: route.hash });
  }
}
function keepDraftForMcpStore() {
  if (!editing.value || saving.value) return;
  rememberPersonaEditorDraft(currentAccount(), {
    form,
    originalMemory,
    existing: isExisting.value,
    returnPath: editorReturnPath,
  });
}
const mcpDraft = takePersonaEditorDraft(currentAccount());
if (
  mcpDraft &&
  !route.query.edit &&
  !route.query.editor &&
  (!mcpDraft.existing ||
    store.personas.some((persona) => persona.id === mcpDraft.form.id))
) {
  Object.assign(form, mcpDraft.form);
  originalMemory = mcpDraft.originalMemory;
  editing.value = true;
  editorOriginAccount = currentAccount();
  editorReturnPath = mcpDraft.returnPath;
  if (mcpDraft.existing) {
    const saved = store.personas.find((persona) => persona.id === form.id);
    applyMcpTools(
      saved?.agent?.tools.filter((tool) => tool.startsWith("mcp:")) || [],
    );
    initializeMcpSave(saved);
  } else if (form.agent?.tools.some((tool) => tool.startsWith("mcp:")))
    mcpSaveStatus.value = "draft";
}
watch(
  () => route.query.edit,
  (value) => {
    if (typeof value !== "string") return;
    const persona = store.personas.find((item) => item.id === value);
    const query = { ...route.query };
    delete query.edit;
    delete query.editor;
    delete query.draft;
    void router.replace({ path: route.path, query, hash: route.hash });
    if (persona) open(persona);
  },
  { immediate: true },
);
watch(
  () => [route.query.editor, route.query.draft] as const,
  ([editor, draft]) => {
    cancelMemoryImport();
    importingMemory.value = false;
    leavingDocument.value = false;
    if (editor !== "personality" && editor !== "memory") return;
    if (!editing.value || form.id !== draft) {
      // A stale Forward entry must not replace another partner's unsaved draft.
      const persona = !editing.value
        ? store.personas.find((item) => item.id === draft)
        : undefined;
      if (persona) open(persona);
      else {
        const query = { ...route.query };
        delete query.editor;
        delete query.draft;
        void router.replace({ path: route.path, query, hash: route.hash });
        return;
      }
    }
    const { name, description, systemPrompt, memory, temperature } = form;
    Object.assign(documentDraft, {
      name,
      description,
      systemPrompt,
      memory: memory || "",
      temperature,
    });
    error.value = "";
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  disposed = true;
  mcpSelectionVersion++;
  dailyRefreshVersion++;
  avatarUploadVersion++;
  cancelMemoryImport();
});
async function importMemory(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || saving.value) return;
  memoryImportController?.abort();
  const controller = new AbortController();
  memoryImportController = controller;
  const version = ++memoryImportVersion;
  const target = importTarget.value;
  const source = documentSource.value;
  const account = currentAccount();
  const snapshot = {
    name: source.name,
    description: source.description,
    systemPrompt: source.systemPrompt,
    memory: source.memory || "",
  };
  importingMemory.value = true;
  error.value = "";
  try {
    const result = await readMemoryDocument(file, controller.signal);
    if (version !== memoryImportVersion || !editing.value) return;
    assertAccount(account);
    // 读取期间用户仍可编辑；发生冲突时保留输入，不能被迟到的文件覆盖。
    if (result.kind === "text") {
      if ((source[target] || "") !== snapshot[target])
        throw new Error("内容已修改，请重新导入文档。");
      source[target] =
        target === "systemPrompt"
          ? updateOcTagSelection(
              appendMemoryText(
                stripOcTagBlock(snapshot.systemPrompt),
                stripOcTagBlock(result.text),
              ),
              [
                ...selectedOcTagIds(snapshot.systemPrompt),
                ...selectedOcTagIds(result.text),
              ],
            )
          : appendMemoryText(snapshot[target], result.text);
    } else {
      if ((source[target] || "") !== snapshot[target])
        throw new Error("内容已修改，请重新导入文档。");
      source[target] = result.document[target] || "";
    }
    store.notify("已导入，保存后生效。", "success");
  } catch (cause) {
    if (version === memoryImportVersion)
      error.value = cause instanceof Error ? cause.message : "文档导入失败。";
  } finally {
    if (version === memoryImportVersion) {
      importingMemory.value = false;
      memoryImportController = undefined;
    }
  }
}
async function exportMemory() {
  try {
    const account = currentAccount();
    const target = activeEditor.value || previewDocument.value;
    const source = documentSource.value;
    const content =
      target === "personality"
        ? source.systemPrompt
        : memoryEditorText(source.memory || "");
    const filename = Array.from(documentSource.value.name)
      .filter((character) => character.charCodeAt(0) >= 32)
      .join("")
      .replace(/[<>:"/\\|?*]/g, "_")
      .slice(0, 60);
    assertAccount(account);
    await exportTextFile({
      content,
      filename: `${filename || "AI"}-${target === "personality" ? "性格" : "记忆"}.md`,
      mimeType: "text/markdown;charset=utf-8",
    });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "文档导出失败。";
  }
}
function setConnection() {
  const connection = selectedConnection.value;
  form.model = connection?.defaultModel || "";
}
function revealInvalidField(event: Event) {
  if (!(event.target instanceof HTMLElement)) return;
  let details = event.target.closest("details");
  while (details) {
    details.open = true;
    details = details.parentElement?.closest("details") ?? null;
  }
}
function connectionFor(persona: Persona) {
  return store.connections.find(
    (connection) => connection.id === persona.connectionId,
  );
}
async function uploadAvatar(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const version = ++avatarUploadVersion;
  uploadingAvatar.value = true;
  error.value = "";
  try {
    const avatar = await prepareAvatar(file, (image) =>
      selectAvatarCrop(
        image,
        () => version === avatarUploadVersion && editing.value,
      ),
    );
    if (version === avatarUploadVersion && editing.value) form.avatar = avatar;
  } catch (cause) {
    if (isAvatarCropCancelled(cause)) return;
    if (version === avatarUploadVersion)
      error.value =
        cause instanceof Error
          ? cause.message
          : "头像处理失败，请重新选择图片。";
  } finally {
    if (version === avatarUploadVersion) uploadingAvatar.value = false;
  }
}
async function save() {
  if (
    uploadingAvatar.value ||
    importingMemory.value ||
    saving.value ||
    mcpSaveStatus.value === "saving"
  )
    return;
  error.value = "";
  if (!validateAvatar(form.avatar)) {
    error.value = "请使用本地 JPEG、PNG、WebP 图片或简短文字作为头像。";
    return;
  }
  if (!form.name.trim()) {
    error.value = "请给伙伴取一个名字。";
    return;
  }
  if (form.connectionId && !selectedConnection.value) {
    error.value = "此 AI 连接已不存在，请重新选择。";
    return;
  }
  if (form.connectionId && !form.model.trim()) {
    error.value = "请选择或输入此伙伴使用的模型。";
    return;
  }
  if (
    !Number.isFinite(form.temperature) ||
    form.temperature < 0 ||
    form.temperature > 2
  ) {
    error.value = "温度应在 0–2 之间。";
    return;
  }
  saving.value = true;
  const account = currentAccount();
  try {
    await withRuntimeJob("memory", form.id, async () => {
      assertAccount(account);
      const current = await db.personas.get(form.id);
      assertAccount(account);
      if (isExisting.value && !current)
        throw new Error("此伙伴已被删除，请返回后重新操作。");
      const savedPersona = validateRecord<Persona>(
        "personas",
        {
          ...form,
          narrationEnabled: current?.narrationEnabled === true,
          cover: current?.cover,
          mediaLibrary: current?.mediaLibrary,
          mediaPackId: current?.mediaPackId,
          mediaPackIds: current?.mediaPackIds,
          memoryEnabled: true,
          name: form.name.trim(),
          avatar: form.avatar.trim() || form.name.trim().slice(0, 1),
          description: form.description.trim(),
          systemPrompt: form.systemPrompt.trim(),
          memory: mergeDailyMemoryUpdates(
            originalMemory,
            (form.memory || "").trim(),
            current?.memory || "",
          ),
          agent: form.agent
            ? { ...form.agent, tools: [...form.agent.tools] }
            : undefined,
          model: form.model.trim(),
          updatedAt: Date.now(),
        },
        false,
      );
      await saveCloudPersona(savedPersona);
      assertAccount(account);
    });
    await store.refresh();
    saving.value = false;
    close();
    store.notify("伙伴已保存", "success");
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "保存失败，请检查输入后重试。";
  } finally {
    saving.value = false;
  }
}
async function start(persona: Persona) {
  const connection = connectionFor(persona);
  if (!connection || !connection.enabled || !persona.model) {
    open(persona);
    error.value = "请先选择已启用的 AI 连接与模型，再开启对话。";
    return;
  }
  pending.value = persona.id;
  try {
    const conversation = await store.createChat(persona.id);
    await router.push(`/chats/${conversation.id}`);
  } catch (cause) {
    store.notify(
      cause instanceof Error ? cause.message : "暂时无法开启对话。",
      "error",
    );
  } finally {
    pending.value = "";
  }
}
async function remove(persona: Persona) {
  const account = currentAccount();
  try {
    await ElMessageBox.confirm(
      `删除「${persona.name}」？相关私聊记录会一并删除，群聊中也会移除该成员，定时任务将取消。`,
      "删除 AI 伙伴",
      {
        confirmButtonText: "删除伙伴",
        cancelButtonText: "取消",
        type: "warning",
      },
    );
  } catch {
    return;
  }
  pending.value = persona.id;
  try {
    assertAccount(account);
    await deleteCloudPersona(persona.id);
    assertAccount(account);
    await store.refresh();
    store.notify("伙伴已删除。", "success");
  } catch (cause) {
    store.notify(
      cause instanceof Error ? cause.message : "删除失败，请重试。",
      "error",
    );
  } finally {
    pending.value = "";
  }
}
</script>

<template>
  <section
    v-if="activeEditor"
    class="page persona-document-page"
    data-onboarding-editor="personas"
    @keydown.esc="!$event.defaultPrevented && finishDocumentEditor(false)"
    :aria-label="activeEditor === 'personality' ? '编辑性格' : '编辑长期记忆'"
  >
    <header class="document-heading">
      <button
        class="btn"
        :disabled="leavingDocument"
        @click="finishDocumentEditor(false)"
      >
        取消
      </button>
      <h1>{{ activeEditor === "personality" ? "性格" : "长期记忆" }}</h1>
      <button
        class="btn primary"
        :disabled="
          importingMemory ||
          leavingDocument ||
          (activeEditor === 'personality' && personalityTooLong)
        "
        @click="finishDocumentEditor(true)"
      >
        完成
      </button>
    </header>
    <div v-if="activeEditor === 'personality'" class="document-settings">
      <PersonalityPresetPicker
        :model-value="
          draftPersonality?.id ||
          (editablePersonality.trim() ? 'custom' : 'blank')
        "
        :disabled="saving || importingMemory || leavingDocument"
        @apply="applyPersonalityChoice"
      />
      <OcTagLibrary
        v-model="selectedOcTags"
        :disabled="saving || importingMemory || leavingDocument"
      />
    </div>
    <p
      v-if="activeEditor === 'personality' && personalityTooLong"
      class="error-text"
      role="alert"
    >
      性格正文与标签定义合计超过 100,000 字符，请减少内容或标签后再完成。
    </p>
    <div class="document-writing-area">
      <label
        class="sr-only"
        :for="
          activeEditor === 'personality'
            ? 'persona-prompt'
            : 'persona-long-memory'
        "
      >
        {{ activeEditor === "personality" ? "角色提示词" : "长期记忆" }}
      </label>
      <textarea
        v-if="activeEditor === 'personality'"
        id="persona-prompt"
        ref="personalityInput"
        v-model="editablePersonality"
        maxlength="100000"
        :placeholder="personalityPlaceholder"
        spellcheck="false"
      ></textarea>
      <textarea
        v-else
        id="persona-long-memory"
        v-model="editableMemory"
        maxlength="100000"
        placeholder="可以记下你们的共同经历、偏好，以及重要的约定。"
      ></textarea>
    </div>
    <footer class="document-footer">
      <div class="memory-toolbar">
        <button
          class="btn small"
          :aria-label="importDocumentLabel"
          :disabled="importingMemory"
          @click="memoryInput?.click()"
        >
          <Upload :size="14" />{{
            importingMemory ? "读取中…" : importDocumentLabel
          }}
        </button>
        <div class="memory-download-actions">
          <button
            class="btn small"
            :aria-label="exportDocumentLabel"
            :title="exportDocumentLabel"
            :disabled="importingMemory"
            @click="exportMemory"
          >
            <Download :size="15" /><span>{{ exportDocumentLabel }}</span>
          </button>
          <MemoryDocumentImportHelp
            :target="importTarget"
            :disabled="importingMemory || saving || leavingDocument"
          />
        </div>
        <input
          ref="memoryInput"
          class="document-file-input"
          type="file"
          accept=".pdf,.docx,.doc,.rtf,.md,.markdown,.txt,.json,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/rtf,text/rtf,text/plain,text/markdown,application/json"
          aria-label="本地记忆文档"
          @change="importMemory"
        />
      </div>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </footer>
  </section>
  <div v-else class="page personas-page">
    <header class="page-heading collection-heading">
      <h1>
        AI 伙伴
        <span class="badge neutral">{{ store.personas.length }}</span>
      </h1>
      <button
        class="btn primary"
        data-onboarding="persona-create"
        @click="open()"
      >
        <Plus :size="16" /> 创建伙伴
      </button>
    </header>
    <section v-if="!store.personas.length" class="card empty-state">
      <UsersRound :size="35" :stroke-width="1.3" />
      <h2>暂无 AI</h2>
      <button class="btn primary" @click="open()">
        <Plus :size="15" /> 创建第一位伙伴
      </button>
    </section>
    <section v-else class="personas-grid" aria-label="AI 伙伴列表">
      <article
        v-for="persona in store.personas"
        :key="persona.id"
        class="persona-card"
      >
        <button
          class="contact-open"
          :disabled="!!pending"
          :aria-label="'与' + persona.name + '聊一聊'"
          @click="start(persona)"
        >
          <UserAvatar
            :avatar="persona.avatar"
            :name="persona.name"
            :size="44"
          />
          <span class="contact-info">
            <strong>{{ persona.name }}</strong>
            <span>{{
              persona.description || persona.model || "未配置模型"
            }}</span>
          </span>
        </button>
        <div class="persona-card-tools">
          <RouterLink
            class="btn icon"
            :to="`/personas/${encodeURIComponent(persona.id)}`"
            :aria-label="'查看' + persona.name + '的主页'"
          >
            <Images :size="15" />
          </RouterLink>
          <button
            class="btn icon"
            :aria-label="'编辑' + persona.name"
            @click="open(persona)"
          >
            <Pencil :size="15" />
          </button>
          <button
            class="btn icon"
            :disabled="!!pending"
            :aria-label="'删除' + persona.name"
            @click="remove(persona)"
          >
            <Trash2 :size="14" />
          </button>
        </div>
        <div class="persona-card-meta">
          <span
            class="persona-kind"
            :class="{
              enabled: resolveAgentConfiguration(persona.agent).enabled,
            }"
          >
            {{
              resolveAgentConfiguration(persona.agent).enabled
                ? "伙伴能力已开启"
                : "伙伴能力已关闭"
            }}
          </span>
          <span class="persona-model">{{
            persona.model || "尚未选择模型"
          }}</span>
        </div>
      </article>
    </section>
    <div v-if="!store.connections.length" class="info-banner">
      <Settings2 :size="16" />
      <p>
        聊天前请配置 AI 连接。<RouterLink to="/settings/connections"
          >去添加连接 →</RouterLink
        >
      </p>
    </div>
    <AppDialog
      v-if="editing"
      compact
      variant="settings"
      :title="isExisting ? '编辑 AI 伙伴' : '添加 AI'"
      @close="close"
      ><form
        id="persona-form"
        data-onboarding-editor="personas"
        class="persona-form"
        @submit.prevent="save"
        @invalid.capture="revealInvalidField"
      >
        <div class="persona-identity">
          <button
            class="avatar-upload"
            type="button"
            :disabled="uploadingAvatar || saving"
            aria-label="上传头像"
            @click="avatarInput?.click()"
          >
            <UserAvatar :avatar="form.avatar" :name="form.name" :size="80" />
            <span class="avatar-edit"><Pencil :size="12" /></span>
          </button>
          <input
            id="persona-avatar-file"
            ref="avatarInput"
            class="avatar-file-input"
            type="file"
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            aria-label="AI 头像文件"
            @change="uploadAvatar"
          />
          <div class="field identity-name">
            <label for="persona-name">伙伴的名字</label
            ><input
              id="persona-name"
              v-model="form.name"
              placeholder="取个名字"
              maxlength="100"
              required
            />
          </div>
        </div>
        <div class="form-grid">
          <section
            class="persona-documents persona-workspace full"
            aria-label="伙伴文档"
          >
            <div class="persona-workspace-heading">
              <div
                class="persona-document-tabs"
                role="tablist"
                aria-label="伙伴文档"
                @keydown="previewDocumentKeydown"
              >
                <button
                  id="persona-personality-tab"
                  type="button"
                  role="tab"
                  :aria-selected="previewDocument === 'personality'"
                  :tabindex="previewDocument === 'personality' ? 0 : -1"
                  aria-controls="persona-personality-preview"
                  @click="previewDocument = 'personality'"
                >
                  <Smile :size="17" aria-hidden="true" />性格
                </button>
                <button
                  id="persona-memory-tab"
                  type="button"
                  role="tab"
                  :aria-selected="previewDocument === 'memory'"
                  :tabindex="previewDocument === 'memory' ? 0 : -1"
                  aria-controls="persona-memory-preview"
                  @click="previewDocument = 'memory'"
                >
                  <BookOpen :size="17" aria-hidden="true" />记忆
                </button>
              </div>
              <details
                ref="documentMenu"
                class="persona-document-menu"
                data-overlay
                @keydown.esc.stop.prevent="closeDocumentMenu(true)"
              >
                <summary>
                  <FolderInput :size="16" aria-hidden="true" />文档操作
                </summary>
                <div class="field full persona-document-tools">
                  <div class="memory-toolbar">
                    <button
                      class="btn small"
                      type="button"
                      :aria-label="importDocumentLabel"
                      :disabled="importingMemory || saving"
                      @click="memoryInput?.click()"
                    >
                      <Upload :size="21" aria-hidden="true" />{{
                        importingMemory ? "读取中…" : importDocumentLabel
                      }}
                    </button>
                    <div class="memory-download-actions">
                      <button
                        class="btn small"
                        type="button"
                        :aria-label="exportDocumentLabel"
                        :title="exportDocumentLabel"
                        :disabled="importingMemory || saving"
                        @click="exportMemory"
                      >
                        <FileOutput :size="21" aria-hidden="true" /><span>{{
                          exportDocumentLabel
                        }}</span>
                      </button>
                      <MemoryDocumentImportHelp
                        :target="importTarget"
                        :disabled="importingMemory || saving"
                      />
                    </div>
                    <input
                      ref="memoryInput"
                      class="document-file-input"
                      type="file"
                      accept=".pdf,.docx,.doc,.rtf,.md,.markdown,.txt,.json,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/rtf,text/rtf,text/plain,text/markdown,application/json"
                      aria-label="本地记忆文档"
                      @change="importMemory"
                    />
                  </div>
                </div>
              </details>
            </div>
            <section
              v-show="previewDocument === 'personality'"
              id="persona-personality-preview"
              class="persona-document-preview personality-details"
              role="tabpanel"
              aria-labelledby="persona-personality-tab"
            >
              <header>
                <strong>{{
                  selectedPersonality?.name ||
                  (form.systemPrompt.trim() ? "自定义性格" : "空白性格")
                }}</strong>
                <button
                  class="btn small"
                  type="button"
                  aria-label="编辑性格"
                  @click="openDocumentEditor('personality')"
                >
                  <Pencil :size="13" aria-hidden="true" />编辑
                </button>
              </header>
              <p class="persona-document-excerpt">{{ personalityPreview }}</p>
            </section>
            <section
              v-show="previewDocument === 'memory'"
              id="persona-memory-preview"
              class="persona-document-preview memory-details"
              role="tabpanel"
              aria-labelledby="persona-memory-tab"
            >
              <header>
                <strong>长期记忆</strong>
                <button
                  class="btn small"
                  type="button"
                  aria-label="编辑长期记忆"
                  @click="openDocumentEditor('memory')"
                >
                  <Pencil :size="13" aria-hidden="true" />编辑
                </button>
              </header>
              <p class="persona-document-excerpt">{{ memoryPreview }}</p>
            </section>
            <DailyMemorySettings
              v-if="isExisting"
              class="persona-daily-memory"
              compact
              :persona-id="form.id"
              :disabled="saving || importingMemory"
              @written="refreshDailyMemory"
            />
          </section>
          <div class="persona-configuration full">
            <div class="field full persona-service">
              <label for="persona-connection">AI 服务</label
              ><AppSelect
                id="persona-connection"
                v-if="store.connections.length"
                v-model="form.connectionId"
                label="AI 服务"
                :options="connectionOptions"
                :disabled="saving"
                @change="setConnection"
              />
              <RouterLink
                v-if="!store.connections.length"
                class="btn secondary add-service"
                to="/settings/connections"
                ><Plus :size="15" />添加 AI 服务</RouterLink
              >
            </div>
            <AgentCapabilities
              v-if="form.agent"
              v-model="form.agent"
              class="full"
              :disabled="saving"
              :mcp-save-status="mcpSaveStatus"
              :mcp-save-error="mcpSaveError"
              @manage-mcp="keepDraftForMcpStore"
              @mcp-change="saveSelectedMcp"
              @retry-mcp="retryMcpSave"
            />
            <details class="persona-options full">
              <summary>模型参数</summary>
              <div class="form-grid">
                <div class="field">
                  <label for="persona-model">模型</label>
                  <input
                    id="persona-model"
                    v-model="form.model"
                    :disabled="!form.connectionId"
                    :required="!!form.connectionId"
                    maxlength="200"
                    placeholder="跟随所选服务"
                  />
                </div>
                <div class="field">
                  <label for="persona-temperature">温度</label
                  ><input
                    id="persona-temperature"
                    v-model.number="form.temperature"
                    aria-describedby="persona-temperature-help"
                    type="number"
                    min="0"
                    max="2"
                    step="0.01"
                    required
                  />
                  <p id="persona-temperature-help" class="help-text">
                    较低时回答更稳定，较高时表达更多样。
                  </p>
                </div>
              </div>
            </details>
          </div>
          <p v-if="error" class="error-text full" role="alert">{{ error }}</p>
        </div>
      </form>
      <template #footer
        ><button class="btn" :disabled="saving" @click="close">取消</button
        ><button
          class="btn primary"
          form="persona-form"
          type="submit"
          :disabled="
            saving ||
            uploadingAvatar ||
            importingMemory ||
            mcpSaveStatus === 'saving'
          "
        >
          {{ saving ? "正在保存…" : "保存伙伴" }}
        </button></template
      ></AppDialog
    >
  </div>
  <AvatarCropper
    v-if="avatarCropImage"
    :image="avatarCropImage"
    @close="cancelAvatarCrop"
    @save="confirmAvatarCrop"
  />
</template>

<style scoped>
.personas-page {
  max-width: 900px;
}
.persona-document-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 840px;
  min-height: min(780px, calc(100dvh - 110px));
  gap: 14px;
  background: var(--panel);
}
.document-heading {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr) 64px;
  align-items: center;
  gap: 12px;
}
.document-heading h1 {
  margin: 0;
  text-align: center;
  font-size: calc(18px * var(--ui-font-scale, 1));
}
.document-heading .btn {
  min-height: 44px;
  padding: 6px 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  font-size: calc(14px * var(--ui-font-scale, 1));
}
.document-heading .btn:first-child {
  color: var(--muted);
}
.document-heading .primary {
  color: var(--on-accent);
  background: var(--accent);
}
.document-settings {
  flex-shrink: 0;
  padding: 0 14px;
  border-radius: 14px;
  background: var(--soft);
}
.document-settings :deep(.personality-presets),
.document-settings :deep(.oc-tag-library) {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
.document-settings > :deep(:last-child) {
  border-top: 1px solid var(--line);
}
.document-settings :deep(.oc-tag-copy) {
  display: none;
}
.document-writing-area {
  display: flex;
  flex: 1;
  min-height: 340px;
}
.document-writing-area textarea {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 380px;
  padding: 12px 4px;
  border: 0;
  border-radius: 0;
  background: var(--panel);
  color: var(--ink);
  font-family: inherit;
  font-size: max(16px, calc(16px * var(--ui-font-scale, 1)));
  line-height: 1.85;
  resize: vertical;
}
.document-writing-area textarea::placeholder {
  color: var(--muted);
  opacity: 0.72;
}
.document-writing-area textarea:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 45%, transparent);
  outline-offset: 2px;
}
.document-footer {
  flex-shrink: 0;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
.document-footer .error-text {
  margin-top: 10px;
}
.persona-workspace {
  position: relative;
  min-width: 0;
  padding: 8px 18px 16px;
  border: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  border-radius: 20px;
  background: var(--panel);
}
.persona-workspace-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--line);
}
.persona-document-tabs {
  display: flex;
  align-items: center;
  gap: 18px;
  min-width: 0;
}
.persona-document-tabs > button {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 48px;
  padding: 0 1px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: calc(14px * var(--ui-font-scale, 1));
  cursor: pointer;
}
.persona-document-tabs > button[aria-selected="true"] {
  color: var(--ink);
  font-weight: 600;
}
.persona-document-tabs > button[aria-selected="true"]::after {
  position: absolute;
  inset: auto 0 -1px;
  height: 3px;
  border-radius: 3px;
  background: var(--accent);
  content: "";
}
.persona-document-tabs > button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: 5px;
}
.persona-document-preview {
  min-width: 0;
  padding: 16px 0 18px;
}
.persona-document-preview > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
.persona-document-preview > header > strong {
  min-width: 0;
  overflow: hidden;
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.persona-document-preview > header > .btn {
  min-height: 34px;
  padding: 5px 9px;
  border: 0;
  border-radius: 8px;
  background: var(--soft);
  color: var(--ink);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.persona-document-excerpt {
  display: -webkit-box;
  overflow: hidden;
  min-height: 72px;
  margin: 0;
  color: color-mix(in srgb, var(--ink) 76%, var(--muted));
  font-size: calc(13px * var(--ui-font-scale, 1));
  line-height: 1.85;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  overflow-wrap: anywhere;
  white-space: pre-line;
}
.persona-document-menu {
  position: relative;
  flex-shrink: 0;
}
.persona-document-menu > summary {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  padding: 0;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
  cursor: pointer;
}
.persona-document-menu > .persona-document-tools {
  position: absolute;
  z-index: 5;
  top: calc(100% + 4px);
  right: 0;
  width: 240px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  box-shadow: 0 12px 32px #0002;
}
.collection-heading h1 {
  display: flex;
  align-items: center;
  gap: 9px;
}
.collection-heading > .btn {
  border-radius: 999px;
}
.persona-form .form-grid {
  grid-template-columns: minmax(0, 1fr);
}
.identity-name {
  flex: 1;
  min-width: 0;
}
.identity-name > label {
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.persona-form .identity-name > input {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  font-size: calc(26px * var(--ui-font-scale, 1));
  font-weight: 600;
}
.persona-service {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  align-items: center;
  gap: 14px;
  padding: 15px 0;
  border-bottom: 1px solid var(--line);
}
.persona-service > label {
  font-size: calc(14px * var(--ui-font-scale, 1));
}
.persona-form :deep(.agent-capabilities) {
  padding: 0;
  border: 0;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
}
.persona-form :deep(.agent-capabilities > summary) {
  min-height: 52px;
  padding-block: 10px;
  font-size: calc(14px * var(--ui-font-scale, 1));
}
.avatar-upload {
  position: relative;
  flex: 0 0 auto;
  padding: 0;
  border: 0;
  border-radius: 24px;
  background: transparent;
  cursor: pointer;
}
.avatar-edit {
  position: absolute;
  right: -3px;
  bottom: -3px;
  display: grid;
  place-items: center;
  width: 23px;
  height: 23px;
  border: 2px solid var(--panel);
  border-radius: 50%;
  color: var(--ink);
  background: var(--soft);
}
.avatar-upload:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.add-service {
  justify-self: end;
  justify-content: flex-end;
  width: auto;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: transparent;
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.persona-form input:not([type="file"]),
.persona-form select,
.memory-toolbar .btn {
  min-height: 44px;
}
.personas-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.persona-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 18px 8px;
  min-width: 0;
  padding: calc(20px * var(--ui-space-scale, 1));
  border: 1px solid color-mix(in srgb, var(--line) 65%, transparent);
  border-radius: 22px;
  background: var(--panel);
  transition:
    border-color 0.18s ease,
    background 0.18s ease;
}
.persona-card:hover {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--line));
}
.persona-card-meta {
  display: flex;
  align-items: center;
  gap: 9px;
  grid-column: 1 / -1;
  min-width: 0;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.persona-kind {
  flex-shrink: 0;
  padding: 4px 9px;
  border-radius: 999px;
  background: var(--soft);
}
.persona-kind.enabled {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 9%, var(--panel));
}
.persona-model {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.contact-open {
  display: flex;
  align-items: center;
  gap: calc(12px * var(--ui-space-scale, 1));
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
}
.contact-open:disabled {
  cursor: wait;
}
.contact-info {
  display: flex;
  flex-direction: column;
  gap: calc(5px * var(--ui-space-scale, 1));
  flex: 1;
  min-width: 0;
}
.contact-info strong {
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 500;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.contact-info > span {
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--muted);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.persona-card-tools {
  display: flex;
  align-items: center;
  gap: 2px;
  color: var(--muted);
}
.persona-card-tools .btn.icon {
  width: 36px;
  min-height: 36px;
  padding: 8px;
  border-radius: 50%;
}
.contact-chat {
  color: var(--accent);
  margin-left: 4px;
}
.memory-toolbar {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: center;
  gap: calc(8px * var(--ui-space-scale, 1));
}
.memory-download-actions {
  display: contents;
}
.memory-toolbar .btn,
.memory-toolbar :deep(.memory-template-download) {
  min-width: 0;
  min-height: 40px;
  justify-content: center;
  padding: 8px;
  border: 0;
  border-radius: 8px;
  background: var(--soft);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.persona-document-tools {
  padding: 6px 0 14px;
  border-bottom: 1px solid var(--line);
}
.memory-download-actions :deep(.memory-template-error) {
  grid-column: 1 / -1;
}
.info-banner {
  padding: calc(12px * var(--ui-space-scale, 1));
  margin-top: 16px;
}
.info-banner a {
  color: var(--accent);
  text-decoration: none;
}
.persona-identity {
  position: relative;
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 24px 20px;
  margin-bottom: 18px;
  border: 1px solid color-mix(in srgb, #bc7e96 18%, var(--line));
  border-radius: 22px;
  background: linear-gradient(
    125deg,
    color-mix(in srgb, #d5a5b8 20%, var(--panel)),
    color-mix(in srgb, #b5c8df 15%, var(--panel))
  );
}
.persona-identity :deep(.user-avatar) {
  box-shadow: 0 6px 18px #35202e12;
}
.avatar-picker {
  flex: 1;
  min-width: 0;
}
.avatar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: calc(6px * var(--ui-space-scale, 1));
}
.avatar-file-input,
.document-file-input {
  display: none;
}
.avatar-picker .help-text {
  margin: 6px 0;
}
.field label > .muted {
  margin-left: auto;
}
.persona-form .help-text {
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.persona-form .form-grid {
  gap: 14px;
}
.persona-form > .form-grid {
  gap: 16px;
}
.persona-options {
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
}
.persona-options > summary {
  min-height: 52px;
  padding: 13px 0;
  color: var(--ink);
  font-size: calc(14px * var(--ui-font-scale, 1));
  cursor: pointer;
}
.persona-options[open] > summary {
  color: var(--ink);
}
.persona-options > .form-grid {
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  padding: 0 0 12px;
}
.persona-options .field {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  align-items: center;
  gap: 14px;
}
.persona-options .field > label {
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.persona-options .field > .help-text {
  grid-column: 2;
  margin: 0;
}
.persona-options input {
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: var(--soft);
}
#persona-model {
  font-family: ui-monospace, "Courier Prime", monospace;
  font-size: calc(13px * var(--ui-font-scale, 1));
}
:global(.dialog-settings:has(.persona-form)) {
  width: min(600px, 100%);
}
:global(.dialog-settings:has(.persona-form) .dialog-body) {
  padding: 20px;
  background: color-mix(in srgb, var(--soft) 65%, var(--panel));
}
:global(.dialog-settings:has(.persona-form) .dialog-footer) {
  border-top: 1px solid var(--line);
  background: var(--panel);
}
:global(.dialog-settings:has(.persona-form) .dialog-footer .btn) {
  min-height: 46px;
}
:global(.dialog-settings:has(.persona-form) .dialog-footer .btn:not(.primary)) {
  border-color: transparent;
  background: transparent;
  color: var(--muted);
}
.persona-form .memory-toolbar {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
}
.persona-form .memory-download-actions {
  display: contents;
}
.persona-form .memory-toolbar .btn,
.persona-form .memory-toolbar :deep(.memory-template-download) {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 9px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: calc(12px * var(--ui-font-scale, 1));
  line-height: 1.5;
  cursor: pointer;
}
.persona-form .memory-download-actions > .btn,
.persona-form .memory-toolbar :deep(.memory-template-download) {
  grid-column: 1 / -1;
}
.persona-form .memory-toolbar .btn:hover,
.persona-form .memory-toolbar :deep(.memory-template-download:hover) {
  background: var(--soft);
}
.persona-form .memory-toolbar .btn > svg,
.persona-form .memory-toolbar :deep(.memory-template-download > svg) {
  width: 16px;
  height: 16px;
  stroke-width: 1.6;
}
.persona-form :deep(.persona-daily-memory) {
  padding: 14px 0 0;
  border: 0;
  border-top: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
}
.persona-form :deep(.persona-daily-memory .daily-memory-toggle) {
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.persona-form :deep(.persona-daily-memory .daily-memory-status) {
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.persona-configuration {
  min-width: 0;
  padding: 0 18px;
  border: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  border-radius: 20px;
  background: var(--panel);
}
.persona-service :deep(.app-select-trigger) {
  min-height: 42px;
  border: 0;
  border-radius: 10px;
  background: var(--soft);
  font-size: calc(13px * var(--ui-font-scale, 1));
}
@media (max-width: 360px) {
  :global(.dialog-settings:has(.persona-form) .dialog-body) {
    padding: 14px;
  }
  .persona-identity {
    gap: 14px;
    padding: 20px 16px;
  }
  .persona-form .identity-name > input {
    font-size: calc(23px * var(--ui-font-scale, 1));
  }
  .persona-workspace {
    padding-inline: 14px;
  }
  .persona-document-tabs {
    gap: 14px;
  }
  .persona-document-menu > summary {
    font-size: calc(10px * var(--ui-font-scale, 1));
  }
}
@media (max-width: 760px) {
  .persona-document-page {
    width: 100%;
    max-width: none;
    height: 100%;
    min-height: 0;
    gap: 12px;
    padding: max(6px, env(safe-area-inset-top)) 16px
      max(12px, env(safe-area-inset-bottom));
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .document-heading {
    flex-shrink: 0;
    margin-inline: -6px;
  }
  .document-heading h1 {
    font-size: calc(17px * var(--ui-font-scale, 1));
  }
  .document-writing-area,
  .document-writing-area textarea {
    min-height: 180px;
  }
  .document-writing-area {
    flex: 1 0 180px;
  }
  .document-writing-area textarea {
    padding: 4px 2px;
    resize: none;
  }
  .document-footer {
    padding-bottom: 0;
  }
  .personas-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .contact-chat {
    display: none;
  }
  .persona-card {
    padding: 18px 16px;
    gap: 16px 6px;
  }
  .contact-open {
    gap: calc(10px * var(--ui-space-scale, 1));
  }
  .template-grid {
    gap: calc(6px * var(--ui-space-scale, 1));
  }
  .collection-heading > .btn {
    font-size: calc(12px * var(--ui-font-scale, 1));
    padding: 7px 10px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .persona-card {
    transition: none;
  }
  .persona-document-preview {
    transition: none;
  }
}
</style>
