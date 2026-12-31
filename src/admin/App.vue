<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import {
  LayoutDashboard,
  UsersRound,
  Megaphone,
  MessageSquareText,
  Images,
  Settings2,
  ShieldCheck,
  LogOut,
  ArrowLeft,
  LoaderCircle,
  Video,
  Palette,
  MoreHorizontal,
} from "lucide-vue-next";
import {
  adminSession,
  initializeAdmin,
  loginAdmin,
  logoutAdmin,
  expireAdminIfNeeded,
  adminReturnPath,
} from "./session";
import { isPersistentAdminApp } from "./device-storage";
import AdminUpdatePrompt from "./components/AdminUpdatePrompt.vue";
import AdminDialog from "./components/AdminDialog.vue";

const links = computed(() => [
  { path: "/dashboard", label: "仪表盘", icon: LayoutDashboard },
  { path: "/users", label: "用户", icon: UsersRound },
  { path: "/announcements", label: "公告", icon: Megaphone },
  { path: "/feedback", label: "反馈", icon: MessageSquareText },
  { path: "/media", label: "素材", icon: Images },
  { path: "/catalog", label: "内容", icon: Palette },
  { path: "/tutorials", label: "教程", icon: Video },
  { path: "/system", label: "系统", icon: Settings2 },
]);
const identifier = ref("");
const password = ref("");
const key = ref("");
const busy = ref(false);
const error = ref("");
const standalone = import.meta.env.VITE_ADMIN_STANDALONE === "true";
const route = useRoute();
const moreOpen = ref(false);
const mobilePaths = ["/dashboard", "/users", "/feedback", "/media"];
const mobileLinks = computed(() =>
  mobilePaths.flatMap((path) =>
    links.value.filter((link) => link.path === path),
  ),
);
const moreLinks = computed(() =>
  links.value.filter((link) => !mobilePaths.includes(link.path)),
);
const moreActive = computed(() =>
  moreLinks.value.some((link) => link.path === route.path),
);
watch(
  () => route.fullPath,
  () => {
    moreOpen.value = false;
  },
);
const feedbackConversation = computed(
  () =>
    route.path === "/feedback" &&
    typeof route.query.thread === "string" &&
    !!route.query.thread,
);
const roleLabel = computed(() =>
  adminSession.identity?.role === "super_admin" ? "超级管理员" : "管理员",
);
let expiryTimer: ReturnType<typeof setInterval> | undefined;
async function login() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await loginAdmin(identifier.value, password.value, key.value);
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "后台登录失败，请重试。";
  } finally {
    password.value = "";
    key.value = "";
    busy.value = false;
  }
}
async function leave() {
  if (busy.value) return;
  busy.value = true;
  try {
    const path = await logoutAdmin();
    if (standalone) {
      password.value = "";
      key.value = "";
      error.value = "";
    } else window.location.assign(path);
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "退出未完成，请重试。";
  } finally {
    busy.value = false;
  }
}
function checkExpiry() {
  void expireAdminIfNeeded();
}
function checkVisibility() {
  if (
    !document.hidden &&
    !busy.value &&
    (adminSession.status === "authenticated" ||
      adminSession.status === "unavailable")
  )
    void initializeAdmin(isPersistentAdminApp);
}
onMounted(() => {
  void initializeAdmin();
  expiryTimer = setInterval(checkExpiry, 15000);
  document.addEventListener("visibilitychange", checkVisibility);
});
onBeforeUnmount(() => {
  clearInterval(expiryTimer);
  document.removeEventListener("visibilitychange", checkVisibility);
});
</script>

<template>
  <div class="admin-app">
    <AdminUpdatePrompt v-if="standalone" />
    <section
      v-if="adminSession.status === 'checking'"
      class="admin-auth"
      aria-label="验证后台身份"
    >
      <div class="admin-auth-card" role="status">
        <LoaderCircle :size="26" />
        <p>正在验证后台身份…</p>
      </div>
    </section>
    <section
      v-else-if="adminSession.status !== 'authenticated'"
      class="admin-auth"
      aria-label="后台登录"
    >
      <div class="admin-auth-card">
        <div class="admin-brand">
          <span class="admin-brand-mark"><ShieldCheck :size="24" /></span>
          <div class="admin-brand-copy">
            <strong>樱绊</strong><small>管理后台</small>
          </div>
        </div>
        <h1>管理后台</h1>
        <p>使用已授权的软件账号与管理员密钥登录</p>
        <template v-if="adminSession.status === 'unavailable'">
          <p class="admin-alert" role="alert">{{ adminSession.error }}</p>
          <button
            type="button"
            class="admin-button admin-button-primary"
            @click="initializeAdmin(true)"
          >
            重新连接
          </button>
        </template>
        <form v-else @submit.prevent="login">
          <div class="admin-form-field">
            <label for="admin-identifier">账号</label
            ><input
              id="admin-identifier"
              v-model="identifier"
              autocomplete="username"
              placeholder="用户名或邮箱"
              maxlength="254"
              required
              :disabled="busy"
            />
          </div>
          <div class="admin-form-field">
            <label for="admin-password">密码</label
            ><input
              id="admin-password"
              v-model="password"
              type="password"
              autocomplete="current-password"
              placeholder="软件账号密码"
              required
              :disabled="busy"
            />
          </div>
          <div class="admin-form-field">
            <label for="admin-key">管理员密钥</label
            ><input
              id="admin-key"
              v-model="key"
              type="password"
              autocomplete="off"
              placeholder="输入独立管理员密钥"
              maxlength="512"
              required
              :disabled="busy"
            />
          </div>
          <p
            v-if="error || adminSession.error"
            class="admin-alert"
            role="alert"
          >
            {{ error || adminSession.error }}
          </p>
          <button
            type="submit"
            class="admin-button admin-button-primary"
            :disabled="busy"
          >
            <LoaderCircle v-if="busy" :size="16" />{{
              busy ? "验证中…" : "登录后台"
            }}
          </button>
        </form>
        <p v-if="!standalone" class="admin-auth-note">
          <a :href="adminReturnPath()"><ArrowLeft :size="13" /> 返回软件</a>
        </p>
      </div>
    </section>
    <div
      v-else
      class="admin-shell"
      :class="{
        'admin-shell-chat': feedbackConversation,
        'admin-shell-manage': true,
      }"
      :data-admin-role="adminSession.identity?.role"
    >
      <aside class="admin-sidebar">
        <div class="admin-brand">
          <span class="admin-brand-mark"><ShieldCheck :size="23" /></span>
          <div class="admin-brand-copy">
            <strong>樱绊</strong><small>管理后台</small>
          </div>
        </div>
        <nav class="admin-nav" aria-label="后台导航">
          <RouterLink
            v-for="link in links"
            :key="link.path"
            :to="link.path"
            class="admin-nav-link"
            ><component :is="link.icon" :size="21" />{{
              link.label
            }}</RouterLink
          >
        </nav>
        <div class="admin-sidebar-footer">
          <div class="admin-account">
            <span class="admin-account-avatar">{{
              (
                adminSession.identity?.displayName ||
                adminSession.identity?.username ||
                "管"
              ).slice(0, 1)
            }}</span>
            <div>
              <strong>{{
                adminSession.identity?.displayName ||
                adminSession.identity?.username
              }}</strong
              ><small>{{ roleLabel }}</small>
            </div>
          </div>
          <button
            type="button"
            class="admin-button"
            :disabled="busy"
            @click="leave"
          >
            <LogOut :size="16" />退出后台
          </button>
        </div>
      </aside>
      <header class="admin-mobile-header">
        <div class="admin-brand">
          <span class="admin-brand-mark"><ShieldCheck :size="20" /></span>
          <div class="admin-brand-copy">
            <strong>樱绊</strong><small>{{ roleLabel }}</small>
          </div>
        </div>
        <button
          type="button"
          class="admin-icon-button"
          aria-label="退出后台"
          title="退出后台"
          :disabled="busy"
          @click="leave"
        >
          <LogOut :size="18" />
        </button>
      </header>
      <main id="admin-main" class="admin-main"><RouterView /></main>
      <nav class="admin-bottom-nav" aria-label="后台移动导航">
        <RouterLink
          v-for="link in mobileLinks"
          :key="link.path"
          :to="link.path"
          class="admin-bottom-link"
          ><component :is="link.icon" :size="23" />{{ link.label }}</RouterLink
        >
        <button
          type="button"
          class="admin-bottom-link admin-more-button"
          :class="{ active: moreActive || moreOpen }"
          aria-label="更多管理功能"
          aria-haspopup="dialog"
          :aria-expanded="moreOpen"
          @click="moreOpen = true"
        >
          <MoreHorizontal :size="23" />更多
        </button>
      </nav>
      <AdminDialog
        v-if="moreOpen"
        title="更多管理功能"
        class="admin-more-dialog"
        @close="moreOpen = false"
      >
        <p class="admin-more-account">
          {{ roleLabel }} ·
          {{
            adminSession.identity?.displayName ||
            adminSession.identity?.username
          }}
        </p>
        <nav class="admin-more-grid" aria-label="全部管理功能">
          <RouterLink
            v-for="link in moreLinks"
            :key="link.path"
            :to="link.path"
            class="admin-more-link"
            @click="moreOpen = false"
          >
            <component :is="link.icon" :size="23" /><span>{{
              link.label
            }}</span>
          </RouterLink>
        </nav>
      </AdminDialog>
    </div>
  </div>
</template>

<style>
@media (max-width: 760px) {
  .admin-shell-chat > .admin-mobile-header,
  .admin-shell-chat > .admin-bottom-nav {
    display: none;
  }
  .admin-shell-chat > .admin-main {
    height: 100dvh;
    min-height: 0;
    padding: 0;
  }
}
</style>
