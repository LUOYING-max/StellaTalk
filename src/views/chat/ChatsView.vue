<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ChevronRight, Pencil, Plus, Search } from "lucide-vue-next";
import AppDialog from "../../components/AppDialog.vue";
import ChatListPanel from "../../components/ChatListPanel.vue";
import UserAvatar from "../../components/UserAvatar.vue";
import { useWorkspaceStore } from "../../stores/workspace";
import { credentials } from "../../core/security/credentials";
import type { Persona, Space } from "../../data/models";

const store = useWorkspaceStore();
const router = useRouter();
const route = useRoute();
const isMobile = ref(
  typeof window.matchMedia === "function"
    ? window.matchMedia("(max-width: 760px)").matches
    : window.innerWidth <= 760,
);
const mobilePanel = ref<"chats" | "contacts">("chats");
const online = ref(navigator.onLine);
const contactsQuery = ref("");
const creating = ref(false);
const pickerTab = ref<"private" | "group">("private");
const pickerQuery = ref("");
const opening = ref("");
const credentialRevision = ref(0);
const contacts = computed(() => {
  const keyword = contactsQuery.value.trim().toLocaleLowerCase();
  return store.personas.filter((persona) =>
    [persona.name, persona.model].some((value) =>
      value.toLocaleLowerCase().includes(keyword),
    ),
  );
});
const contactGroups = computed(() => {
  const keyword = contactsQuery.value.trim().toLocaleLowerCase();
  return store.spaces.filter((space) =>
    [space.name, space.description].some((value) =>
      value.toLocaleLowerCase().includes(keyword),
    ),
  );
});
function groupEditPath(id: string) {
  return "/spaces/" + id + "/edit?from=contacts";
}
const pickerContacts = computed(() =>
  store.personas.filter((persona) =>
    persona.name
      .toLocaleLowerCase()
      .includes(pickerQuery.value.trim().toLocaleLowerCase()),
  ),
);
const pickerGroups = computed(() =>
  store.spaces.filter((space) =>
    space.name
      .toLocaleLowerCase()
      .includes(pickerQuery.value.trim().toLocaleLowerCase()),
  ),
);
const hasConnection = computed(() =>
  store.connections.some((connection) => connection.enabled),
);
const profileSubtitle = computed(
  () =>
    store.settings.userSignature || (online.value ? "网络在线" : "网络离线"),
);
function openProfile() {
  window.dispatchEvent(new Event("stellatalk:profile"));
}
// 消息和联系人使用底部导航切换，查询参数支持刷新及浏览器返回。
watch(
  () => route.query.panel,
  (value) => {
    mobilePanel.value = value === "contacts" ? "contacts" : "chats";
  },
  { immediate: true },
);
function groupMembers(spaceId: string) {
  return store.members
    .filter((member) => member.spaceId === spaceId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}
function contactState(persona: Persona) {
  void credentialRevision.value;
  const connection = store.connections.find(
    (item) => item.id === persona.connectionId,
  );
  if (
    !connection?.enabled ||
    !(persona.model || connection.defaultModel).trim()
  )
    return "未配置";
  return credentials.has(connection.apiKeyRef)
    ? persona.model || connection.defaultModel
    : "待输入";
}
function openPicker() {
  pickerQuery.value = "";
  pickerTab.value = "private";
  creating.value = true;
}
// 侧栏和移动入口可直接唤起新建面板，消费参数后避免返回时重复打开。
watch(
  () => route.query.new,
  (value) => {
    if (!value) return;
    openPicker();
    const query = { ...route.query };
    delete query.new;
    void router.replace({ path: route.path, query, hash: route.hash });
  },
  { immediate: true },
);

// 新建前校验配置和凭据，不写入无效的空会话。
async function checkConfiguration(personas: Persona[]) {
  const missing = personas.find((persona) => {
    const connection = store.connections.find(
      (item) => item.id === persona.connectionId,
    );
    return (
      !connection?.enabled || !(persona.model || connection.defaultModel).trim()
    );
  });
  if (missing) {
    store.notify("请先为“" + missing.name + "”配置连接和模型。");
    creating.value = false;
    await router.push("/settings/personas");
    return false;
  }
  const locked = personas.some((persona) => {
    const connection = store.connections.find(
      (item) => item.id === persona.connectionId,
    );
    return !connection || !credentials.has(connection.apiKeyRef);
  });
  if (locked) {
    store.notify("请先输入 API Key。");
    creating.value = false;
    await router.push("/settings/connections");
    return false;
  }
  return true;
}
async function start(persona: Persona) {
  if (opening.value) return;
  opening.value = persona.id;
  try {
    if (!(await checkConfiguration([persona]))) return;
    const chat = await store.createChat(persona.id);
    creating.value = false;
    await router.push("/chats/" + chat.id);
  } catch (error) {
    store.notify(
      error instanceof Error ? error.message : "无法新建聊天。",
      "error",
    );
  } finally {
    opening.value = "";
  }
}
async function startGroup(space: Space) {
  if (opening.value) return;
  opening.value = space.id;
  try {
    const members = groupMembers(space.id);
    const personas = members
      .map((member) =>
        store.personas.find((persona) => persona.id === member.personaId),
      )
      .filter((persona): persona is Persona => !!persona);
    if (!members.length || personas.length !== members.length) {
      store.notify("请先为群聊添加有效成员。");
      creating.value = false;
      await router.push(
        mobilePanel.value === "contacts"
          ? groupEditPath(space.id)
          : "/spaces/" + space.id + "/edit",
      );
      return;
    }
    if (!(await checkConfiguration(personas))) return;
    const chat = await store.createGroupChat(space.id);
    creating.value = false;
    await router.push("/chats/" + chat.id);
  } catch (error) {
    store.notify(
      error instanceof Error ? error.message : "无法新建群聊。",
      "error",
    );
  } finally {
    opening.value = "";
  }
}
const updateCredentials = () => {
  credentialRevision.value++;
};
const updateNetwork = () => {
  online.value = navigator.onLine;
};
let mobileQuery: MediaQueryList | undefined;
const updateViewport = (event: MediaQueryListEvent) => {
  isMobile.value = event.matches;
};
onMounted(() => {
  if (typeof window.matchMedia === "function") {
    mobileQuery = window.matchMedia("(max-width: 760px)");
    isMobile.value = mobileQuery.matches;
    mobileQuery.addEventListener("change", updateViewport);
  }
  window.addEventListener("stellatalk:credentials", updateCredentials);
  window.addEventListener("online", updateNetwork);
  window.addEventListener("offline", updateNetwork);
});
onBeforeUnmount(() => {
  mobileQuery?.removeEventListener("change", updateViewport);
  window.removeEventListener("stellatalk:credentials", updateCredentials);
  window.removeEventListener("online", updateNetwork);
  window.removeEventListener("offline", updateNetwork);
});
</script>

<template>
  <div class="chats-view">
    <header v-if="isMobile" class="mobile-chat-header">
      <div class="mobile-topbar">
        <button
          type="button"
          class="profile-entry"
          data-onboarding="profile"
          aria-label="我的资料"
          @click="openProfile"
        >
          <UserAvatar
            :avatar="store.settings.userAvatar"
            :name="store.settings.userName"
            :size="46"
          />
          <span class="mobile-profile-copy">
            <h1>{{ store.settings.userName }}</h1>
            <span class="mobile-profile-subtitle">
              <span
                class="network-dot"
                :class="{ offline: !online }"
                :aria-label="online ? '网络在线' : '网络离线'"
                :title="online ? '网络在线' : '网络离线'"
              />
              <span>{{ profileSubtitle }}</span>
            </span>
          </span>
        </button>
        <button
          class="mobile-new-chat"
          data-onboarding="new-chat"
          aria-label="新建聊天"
          title="新建聊天"
          @click="openPicker"
        >
          <Plus :size="29" :stroke-width="1.5" />
        </button>
      </div>
    </header>
    <div
      v-if="mobilePanel === 'chats'"
      id="mobile-chats-panel"
      class="conversation-column"
      aria-label="消息"
    >
      <ChatListPanel :headerless="isMobile" @new-chat="openPicker" />
    </div>
    <section
      v-if="mobilePanel === 'contacts'"
      id="mobile-contacts-panel"
      class="contacts-area"
      aria-label="AI 联系人"
    >
      <header v-if="!isMobile" class="contacts-heading">
        <h2>联系人</h2>
      </header>
      <div class="contacts-body">
        <label class="contacts-search chat-search"
          ><Search :size="15" /><input
            v-model="contactsQuery"
            aria-label="搜索联系人"
            type="search"
            placeholder="搜索伙伴或群聊"
        /></label>
        <section class="contact-section" aria-label="AI 伙伴">
          <header class="contact-section-heading">
            <h3>AI 伙伴</h3>
            <RouterLink to="/settings/personas" aria-label="管理 AI 伙伴"
              >管理</RouterLink
            >
          </header>
          <div v-if="contacts.length" class="contacts-list">
            <button
              v-for="persona in contacts"
              :key="persona.id"
              class="contact-row"
              :aria-label="'与' + persona.name + '聊天'"
              :disabled="!!opening"
              @click="start(persona)"
            >
              <UserAvatar
                :avatar="persona.avatar"
                :name="persona.name"
                :size="40"
              />
              <span class="contact-details"
                ><strong>{{ persona.name }}</strong
                ><small>{{ contactState(persona) }}</small></span
              >
              <ChevronRight :size="14" />
            </button>
          </div>
          <p v-else-if="contactsQuery" class="contacts-empty">
            没有匹配的联系人
          </p>
          <RouterLink v-else class="add-contact" to="/settings/personas"
            ><Plus :size="15" />添加 AI</RouterLink
          >
        </section>
        <section class="contact-section" aria-label="群聊">
          <header class="contact-section-heading">
            <h3>群聊</h3>
            <div class="contact-section-actions">
              <RouterLink :to="groupEditPath('new')" aria-label="创建群聊"
                ><Plus :size="14" />新建</RouterLink
              >
              <RouterLink to="/spaces" aria-label="群聊管理">管理</RouterLink>
            </div>
          </header>
          <div v-if="contactGroups.length" class="contacts-list groups-list">
            <div
              v-for="space in contactGroups"
              :key="space.id"
              class="group-contact"
            >
              <button
                class="contact-row"
                :aria-label="'进入' + space.name"
                :disabled="!!opening"
                @click="startGroup(space)"
              >
                <UserAvatar
                  :avatar="space.icon || '群'"
                  :name="space.name"
                  :size="40"
                  :style="{ background: space.color || 'var(--soft)' }"
                />
                <span class="contact-details"
                  ><strong>{{ space.name }}</strong
                  ><small
                    >{{ groupMembers(space.id).length }} 位成员</small
                  ></span
                >
                <ChevronRight :size="14" />
              </button>
              <RouterLink
                class="group-edit"
                :to="groupEditPath(space.id)"
                :aria-label="'编辑' + space.name"
                :title="'编辑' + space.name"
                ><Pencil :size="15"
              /></RouterLink>
            </div>
          </div>
          <p v-else-if="contactsQuery" class="contacts-empty">没有匹配的群聊</p>
          <p v-else class="contacts-empty">暂无群聊</p>
        </section>
        <div v-if="!hasConnection" class="contact-actions">
          <RouterLink v-if="!hasConnection" to="/settings/connections"
            >添加连接<ChevronRight :size="13"
          /></RouterLink>
        </div>
      </div>
    </section>
    <div v-if="!isMobile" class="chat-idle-pane" aria-hidden="true" />
    <AppDialog v-if="creating" title="新建聊天" @close="creating = false">
      <nav class="picker-tabs" aria-label="新建聊天类型" data-onboarding-editor="chat">
        <button
          :class="{ active: pickerTab === 'private' }"
          :aria-pressed="pickerTab === 'private'"
          @click="pickerTab = 'private'"
        >
          AI 联系人</button
        ><button
          :class="{ active: pickerTab === 'group' }"
          :aria-pressed="pickerTab === 'group'"
          @click="pickerTab = 'group'"
        >
          群聊
        </button>
      </nav>
      <label class="picker-search chat-search"
        ><Search :size="15" /><input
          v-model="pickerQuery"
          aria-label="搜索联系人或群聊"
          type="search"
          placeholder="搜索"
      /></label>
      <div v-if="pickerTab === 'private'" class="picker-list">
        <button
          v-for="persona in pickerContacts"
          :key="persona.id"
          class="contact-row"
          :aria-label="'与' + persona.name + '聊天'"
          :disabled="!!opening"
          @click="start(persona)"
        >
          <UserAvatar
            :avatar="persona.avatar"
            :name="persona.name"
            :size="40"
          /><span class="contact-details"
            ><strong>{{ persona.name }}</strong
            ><small>{{ contactState(persona) }}</small></span
          ><ChevronRight :size="14" />
        </button>
        <p v-if="!pickerContacts.length" class="picker-empty">
          {{ pickerQuery ? "没有匹配的联系人。" : "暂无 AI 联系人。" }}
        </p>
        <RouterLink
          class="picker-create"
          to="/settings/personas"
          @click="creating = false"
          ><Plus :size="15" />添加 AI</RouterLink
        >
      </div>
      <div v-else class="picker-list">
        <button
          v-for="space in pickerGroups"
          :key="space.id"
          class="contact-row"
          :aria-label="'进入' + space.name"
          :disabled="!!opening"
          @click="startGroup(space)"
        >
          <UserAvatar
            :avatar="space.icon || '✳'"
            :name="space.name"
            :size="40"
            :style="{ background: space.color || 'var(--soft)' }"
          /><span class="contact-details"
            ><strong>{{ space.name }}</strong
            ><small>{{ groupMembers(space.id).length }} 位成员</small></span
          ><ChevronRight :size="14" />
        </button>
        <p v-if="!pickerGroups.length" class="picker-empty">
          {{ pickerQuery ? "没有匹配的群聊。" : "暂无群聊。" }}
        </p>
        <RouterLink
          class="picker-create"
          to="/spaces/new/edit"
          @click="creating = false"
          ><Plus :size="15" />创建群聊</RouterLink
        >
      </div>
    </AppDialog>
  </div>
</template>

<style scoped>
.chats-view {
  display: grid;
  grid-template-columns: 300px minmax(0, 1fr);
  height: 100%;
  min-height: 0;
  min-width: 0;
  background: var(--bg);
}
.conversation-column {
  min-width: 0;
  min-height: 0;
  border-right: 1px solid var(--line);
}
.contacts-area {
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  border-right: 1px solid var(--line);
  background: var(--panel);
}
.chat-idle-pane {
  min-width: 0;
  min-height: 0;
  background: var(--bg);
}
@media (min-width: 761px) and (max-width: 1100px) {
  .chats-view {
    grid-template-columns: 268px minmax(0, 1fr);
  }
}
.contacts-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 73px;
  padding: 0 calc(28px * var(--ui-space-scale, 1));
  border-bottom: 1px solid var(--line);
}
.contacts-heading h2 {
  margin: 0;
  font-size: calc(14px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.contacts-heading > a {
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.contacts-heading > a:hover {
  color: var(--ink);
}
.contacts-body {
  max-width: 560px;
  padding: calc(18px * var(--ui-space-scale, 1))
    calc(28px * var(--ui-space-scale, 1));
}
.contact-section {
  margin-top: 22px;
}
.contact-section + .contact-section {
  padding-top: 18px;
  border-top: 1px solid var(--line);
}
.contact-section-heading,
.contact-section-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.contact-section-heading {
  padding: 0 8px 8px;
}
.contact-section-heading h3 {
  margin: 0;
  font-size: calc(12px * var(--ui-font-scale, 1));
  font-weight: 500;
  color: var(--muted);
}
.contact-section-heading a {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.group-contact {
  display: flex;
  align-items: center;
  gap: 2px;
}
.group-contact .contact-row {
  flex: 1;
}
.group-edit {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 36px;
  height: 44px;
  border-radius: 10px;
  color: var(--muted);
}
.group-edit:hover {
  color: var(--ink);
  background: var(--soft);
}
.contact-row {
  display: flex;
  align-items: center;
  gap: calc(11px * var(--ui-space-scale, 1));
  width: 100%;
  min-width: 0;
  padding: calc(12px * var(--ui-space-scale, 1))
    calc(8px * var(--ui-space-scale, 1));
  border: 0;
  border-radius: 6px;
  color: var(--ink);
  background: var(--bg);
  text-align: left;
}
.contact-row:hover {
  background: var(--soft);
}
.contact-row:disabled {
  opacity: 0.65;
}
.contact-details {
  flex: 1;
  min-width: 0;
}
.contact-details strong {
  display: block;
  font-size: calc(13px * var(--ui-font-scale, 1));
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.contact-details small {
  display: block;
  margin-top: calc(4px * var(--ui-space-scale, 1));
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.contact-row > svg {
  color: var(--muted);
}
.contact-actions {
  display: grid;
  gap: calc(16px * var(--ui-space-scale, 1));
  margin-top: calc(17px * var(--ui-space-scale, 1));
  padding: calc(18px * var(--ui-space-scale, 1))
    calc(8px * var(--ui-space-scale, 1));
  border-top: 1px solid var(--line);
}
.contact-actions a {
  display: flex;
  align-items: center;
  gap: calc(8px * var(--ui-space-scale, 1));
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.contact-actions a > svg:last-child {
  margin-left: auto;
}
.contact-actions a:hover {
  color: var(--ink);
}
.add-contact {
  display: flex;
  align-items: center;
  gap: calc(8px * var(--ui-space-scale, 1));
  padding: calc(15px * var(--ui-space-scale, 1))
    calc(8px * var(--ui-space-scale, 1));
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.contacts-empty {
  padding: calc(22px * var(--ui-space-scale, 1))
    calc(8px * var(--ui-space-scale, 1));
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.picker-tabs {
  display: flex;
  gap: calc(5px * var(--ui-space-scale, 1));
  padding-bottom: calc(15px * var(--ui-space-scale, 1));
}
.picker-tabs button {
  padding: calc(5px * var(--ui-space-scale, 1))
    calc(13px * var(--ui-space-scale, 1));
  border: 0;
  border-radius: 6px;
  background: var(--panel);
  color: var(--muted);
  font: inherit;
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.picker-tabs button.active {
  background: var(--soft);
  color: var(--ink);
  font-weight: 500;
}
.chat-search {
  display: flex;
  align-items: center;
  gap: calc(9px * var(--ui-space-scale, 1));
  height: 36px;
  min-width: 0;
  padding: 0 calc(11px * var(--ui-space-scale, 1));
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--muted);
  background: var(--bg);
}
.chat-search:focus-within {
  border-color: var(--accent);
}
.chat-search input {
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: 0;
  font: inherit;
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--ink);
  background: var(--bg);
}
.picker-search {
  margin-bottom: calc(11px * var(--ui-space-scale, 1));
}
.picker-list {
  min-height: 100px;
}
.picker-list .contact-row {
  background: var(--panel);
}
.picker-list .contact-row:hover {
  background: var(--soft);
}
.picker-empty {
  padding: calc(28px * var(--ui-space-scale, 1))
    calc(10px * var(--ui-space-scale, 1));
  text-align: center;
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.picker-create {
  display: flex;
  align-items: center;
  gap: calc(9px * var(--ui-space-scale, 1));
  padding: calc(14px * var(--ui-space-scale, 1))
    calc(10px * var(--ui-space-scale, 1));
  margin-top: calc(10px * var(--ui-space-scale, 1));
  border-top: 1px solid var(--line);
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--ink);
}
@media (max-width: 760px) {
  .chats-view {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--panel);
  }
  .mobile-chat-header {
    flex-shrink: 0;
    background: var(--list-bg);
  }
  .mobile-topbar {
    display: flex;
    align-items: center;
    gap: calc(11px * var(--ui-space-scale, 1));
    padding: calc(20px * var(--ui-space-scale, 1) + env(safe-area-inset-top))
      calc(19px * var(--ui-space-scale, 1))
      calc(14px * var(--ui-space-scale, 1));
    min-height: 83px;
  }
  .profile-entry {
    display: inline-flex;
    align-items: center;
    gap: calc(12px * var(--ui-space-scale, 1));
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--ink);
    text-align: left;
  }
  .mobile-topbar h1 {
    font-size: calc(20px * var(--ui-font-scale, 1));
    font-weight: 600;
    margin: 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .profile-entry :deep(.user-avatar) {
    border-radius: 50%;
  }
  .mobile-profile-copy {
    display: grid;
    gap: calc(2px * var(--ui-space-scale, 1));
    min-width: 0;
  }
  .mobile-profile-subtitle {
    display: flex;
    align-items: center;
    gap: calc(5px * var(--ui-space-scale, 1));
    min-width: 0;
    color: var(--muted);
    font-size: calc(12px * var(--ui-font-scale, 1));
    line-height: 1.5;
  }
  .mobile-profile-subtitle > span:last-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .network-dot {
    width: 6px;
    height: 6px;
    flex-shrink: 0;
    border-radius: 50%;
    background: #29b879;
  }
  .network-dot.offline {
    background: var(--muted);
  }
  .mobile-new-chat {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    border-radius: 12px;
    color: var(--ink);
    background: transparent;
  }
  .mobile-new-chat:hover {
    color: var(--accent);
  }
  .conversation-column {
    flex: 1;
    min-height: 0;
    border-right: 0;
  }
  .contacts-area {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    background: var(--list-bg);
    border-right: 0;
  }
  .contacts-body {
    max-width: none;
    padding: calc(2px * var(--ui-space-scale, 1))
      calc(18px * var(--ui-space-scale, 1))
      calc(18px * var(--ui-space-scale, 1));
  }
  .contacts-search {
    margin-bottom: calc(12px * var(--ui-space-scale, 1));
    height: 42px;
    border-color: transparent;
    border-radius: 999px;
    background: var(--panel);
  }
  .contacts-search input {
    font-size: calc(16px * var(--ui-font-scale, 1));
    background: transparent;
  }
  .contact-row {
    min-height: 78px;
    padding: calc(13px * var(--ui-space-scale, 1)) 0;
    gap: calc(13px * var(--ui-space-scale, 1));
    background: transparent;
    border-radius: 0;
  }
  .contacts-list .contact-row :deep(.user-avatar) {
    width: 49px !important;
    height: 49px !important;
    border-radius: 50%;
  }
  .contact-details strong {
    font-size: calc(15px * var(--ui-font-scale, 1));
  }
  .contact-details small {
    font-size: calc(12px * var(--ui-font-scale, 1));
    margin-top: calc(5px * var(--ui-space-scale, 1));
  }
  .contact-row + .contact-row {
    border-top: 0;
  }
  .contact-actions {
    margin-top: calc(8px * var(--ui-space-scale, 1));
    padding: calc(16px * var(--ui-space-scale, 1)) 0
      calc(3px * var(--ui-space-scale, 1));
  }
  .picker-list .contact-row {
    padding: calc(12px * var(--ui-space-scale, 1))
      calc(8px * var(--ui-space-scale, 1));
  }
}
</style>
