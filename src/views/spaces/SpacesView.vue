<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import {
  ArrowRight,
  Plus,
  Settings2,
  Users,
  ArrowUpRight,
  Trash2,
} from "lucide-vue-next";
import { ElMessageBox } from "element-plus";
import UserAvatar from "../../components/UserAvatar.vue";
import { useWorkspaceStore } from "../../stores/workspace";
import { repository } from "../../data/repositories";
import type { Space } from "../../data/models";

const store = useWorkspaceStore();
const router = useRouter();
const pending = ref("");
const policies = {
  round_robin: "轮流发言",
  moderator: "主持人模式",
  mention: "自由点名",
};
const membersFor = (id: string) =>
  store.members
    .filter((member) => member.spaceId === id)
    .sort((a, b) => a.sortOrder - b.sortOrder);
const personaFor = (id: string) =>
  store.personas.find((persona) => persona.id === id);
const estimatedCalls = (space: Space) =>
  space.turnPolicy === "mention"
    ? 1
    : Math.min(
        space.maxCalls,
        space.turnPolicy === "moderator"
          ? space.maxCalls
          : membersFor(space.id).length * space.maxRounds,
      );

async function start(space: Space) {
  pending.value = space.id;
  try {
    const chat = await store.createGroupChat(space.id);
    await router.push(`/chats/${chat.id}`);
  } catch (error) {
    store.notify(
      error instanceof Error
        ? error.message
        : "暂时无法开始对话，请检查群聊成员。",
      "error",
    );
  } finally {
    pending.value = "";
  }
}

async function remove(space: Space) {
  try {
    await ElMessageBox.confirm(
      `删除「${space.name}」、成员配置和该群聊的聊天记录？此操作无法撤销。`,
      "删除群聊",
      {
        confirmButtonText: "删除群聊",
        cancelButtonText: "取消",
        type: "warning",
      },
    );
  } catch {
    return;
  }
  pending.value = space.id;
  try {
    await repository.deleteSpace(space.id);
    await store.refresh();
    store.notify("群聊已删除", "success");
  } catch (error) {
    store.notify(
      error instanceof Error ? error.message : "删除失败，请重试。",
      "error",
    );
  } finally {
    pending.value = "";
  }
}
</script>

<template>
  <div class="page spaces-page">
    <header class="page-heading">
      <div>
        <h1>
          群聊 <span class="count">{{ store.spaces.length }}</span>
        </h1>
        <p class="page-subtitle">让不同的伙伴一起参与讨论</p>
      </div>
      <RouterLink class="btn primary" to="/spaces/new/edit"
        ><Plus :size="16" />新建群聊</RouterLink
      >
    </header>
    <section v-if="!store.spaces.length" class="empty-state empty-spaces card">
      <span class="empty-symbol"><Users :size="30" :stroke-width="1.4" /></span>
      <h2>暂无群聊</h2>
      <p>把熟悉的伙伴聚在一起</p>
      <RouterLink
        v-if="!store.personas.length"
        class="text-link"
        to="/settings/personas"
        >添加伙伴 <ArrowRight :size="14"
      /></RouterLink>
    </section>
    <section v-else class="spaces-grid" aria-label="群聊列表">
      <article
        v-for="space in store.spaces"
        :key="space.id"
        class="space-card card"
      >
        <div class="space-card-top">
          <UserAvatar
            class="space-symbol"
            :avatar="space.icon || '✳'"
            :name="space.name"
            :size="36"
            :style="{ background: space.color || 'var(--soft)' }"
          />
          <h2>{{ space.name }}</h2>
          <div class="space-tools">
            <RouterLink
              class="btn icon"
              :to="'/spaces/' + space.id + '/edit'"
              :aria-label="'编辑' + space.name"
              ><Settings2 :size="16"
            /></RouterLink>
            <button
              class="btn icon"
              :disabled="!!pending"
              :aria-label="'删除' + space.name"
              @click="remove(space)"
            >
              <Trash2 :size="15" />
            </button>
          </div>
        </div>
        <p v-if="space.description" class="space-description">
          {{ space.description }}
        </p>
        <div class="space-members">
          <div class="avatar-stack">
            <UserAvatar
              v-for="member in membersFor(space.id).slice(0, 5)"
              :key="member.personaId"
              class="member-avatar"
              :title="personaFor(member.personaId)?.name"
              :avatar="personaFor(member.personaId)?.avatar"
              :name="personaFor(member.personaId)?.name || '?'"
              :size="26"
            />
          </div>
          <span>{{ membersFor(space.id).length }} 位成员</span>
          <span class="badge">{{ policies[space.turnPolicy] }}</span>
        </div>
        <div class="call-preview" aria-label="群聊成员">
          <Users :size="14" /><span>{{
            membersFor(space.id)
              .map(
                (member) => personaFor(member.personaId)?.name || "已删除角色",
              )
              .join("、")
          }}</span>
        </div>
        <div class="space-card-bottom">
          <span
            >{{ space.maxRounds }} 轮 ·
            {{ space.turnPolicy === "moderator" ? "最多" : "预计" }}
            {{ estimatedCalls(space) }} 次调用</span
          >
          <button
            class="btn secondary small"
            :disabled="!!pending || !membersFor(space.id).length"
            @click="start(space)"
          >
            {{ pending === space.id ? "正在打开…" : "打开群聊"
            }}<ArrowUpRight :size="14" />
          </button>
        </div>
      </article>
    </section>
    <p v-if="store.spaces.length" class="local-storage-note">
      发送前可确认成员和调用预算。消息将发送至各角色配置的 AI 服务。
    </p>
  </div>
</template>
<style scoped>
.spaces-page {
  max-width: 960px;
}
.page-subtitle {
  margin-top: 6px;
  color: var(--muted);
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.page-heading > .btn {
  min-height: 44px;
  border-radius: 999px;
  flex-shrink: 0;
}
.page-heading h1 {
  display: flex;
  align-items: center;
  gap: calc(8px * var(--ui-space-scale, 1));
}
.count {
  font-size: calc(12px * var(--ui-font-scale, 1));
  font-weight: 400;
  color: var(--muted);
}
.spaces-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: calc(12px * var(--ui-space-scale, 1));
  margin-top: 20px;
}
.space-card {
  padding: calc(22px * var(--ui-space-scale, 1));
  border-radius: 24px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.space-card-top,
.space-members,
.space-tools,
.space-card-bottom,
.call-preview,
.text-link {
  display: flex;
  align-items: center;
  gap: calc(8px * var(--ui-space-scale, 1));
}
.space-card-top h2 {
  font-size: calc(15px * var(--ui-font-scale, 1));
  margin: 0;
  word-break: break-word;
  min-width: 0;
  flex: 1;
}
.space-symbol {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border-radius: 9px;
  font-size: 20px;
}
.space-tools {
  margin-left: auto;
  gap: 0;
  flex-shrink: 0;
}
.space-tools .btn {
  width: 44px;
  min-height: 44px;
  padding: 11px;
  border-radius: 50%;
}
.space-description {
  font-size: calc(12px * var(--ui-font-scale, 1));
  line-height: 1.6;
  color: var(--muted);
  margin: 0;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.space-members {
  flex-wrap: wrap;
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.avatar-stack {
  display: flex;
  padding-left: 4px;
}
.member-avatar {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 2px solid var(--panel);
  border-radius: 50%;
  background: var(--soft);
  margin-left: -4px;
  color: var(--ink);
  font-size: 11px;
}
.call-preview {
  align-items: flex-start;
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--muted);
  line-height: 1.6;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--soft);
  overflow-wrap: anywhere;
  min-width: 0;
}
.call-preview svg {
  flex-shrink: 0;
  margin-top: 2px;
}
.space-card-bottom {
  justify-content: space-between;
  flex-wrap: wrap;
  padding-top: 4px;
  margin-top: auto;
}
.space-card-bottom .btn {
  min-height: 44px;
  padding-inline: 15px;
  border-radius: 999px;
  margin-left: auto;
}
.space-card-bottom > span {
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.empty-spaces {
  margin-top: 20px;
  padding: calc(30px * var(--ui-space-scale, 1))
    calc(16px * var(--ui-space-scale, 1));
}
.empty-symbol {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  margin-bottom: 8px;
  border-radius: 22px;
  color: var(--accent);
  background: var(--soft);
}
.empty-spaces > p {
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.empty-spaces h2 {
  font-size: calc(15px * var(--ui-font-scale, 1));
  font-weight: 500;
  margin: 0 0 12px;
}
.text-link {
  justify-content: center;
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--accent);
  text-decoration: none;
  min-height: 44px;
}
.local-storage-note {
  margin: 16px 0 0;
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--muted);
  line-height: 1.7;
}
@media (max-width: 760px) {
  .spaces-grid {
    grid-template-columns: 1fr;
  }
  .space-card {
    padding: 18px 16px;
  }
  .page-heading {
    align-items: flex-start;
    gap: 12px;
    flex-wrap: wrap;
  }
  .space-card-top {
    gap: 9px;
  }
  .space-symbol {
    border-radius: 12px;
  }
}
</style>
