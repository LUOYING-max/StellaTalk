<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldMinus,
  ShieldPlus,
  UsersRound,
  X,
} from "lucide-vue-next";
import { adminApi } from "../api";
import { adminSession } from "../session";
import type { AdminAccessKeyResult, AdminUser, AdminUsersPage } from "../types";
import AdminState from "../components/AdminState.vue";
import AdminDialog from "../components/AdminDialog.vue";

const result = ref<AdminUsersPage | null>(null);
const searchDraft = ref("");
const searchQuery = ref("");
const verification = ref<"all" | "verified" | "pending">("all");
const page = ref(0);
const pageSize = 20;
const loading = ref(false);
const error = ref("");
const canManage = computed(() => adminSession.identity?.role === "super_admin");
const changingUser = ref<AdminUser | null>(null);
const changing = ref(false);
const changeError = ref("");
const issuedKey = ref<AdminAccessKeyResult | null>(null);
const copyStatus = ref("");
const copyBusy = ref(false);
const notice = ref("");
let request: AbortController | undefined;
let mutation: AbortController | undefined;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let alive = true;

function roleLabel(user: AdminUser) {
  return user.role === "super_admin"
    ? "超级管理员"
    : user.role === "admin"
      ? "管理员"
      : "普通用户";
}
function prepareChange(user: AdminUser) {
  if (
    !canManage.value ||
    changing.value ||
    user.role === "super_admin" ||
    (!user.emailVerified && user.role !== "admin")
  )
    return;
  changingUser.value = user;
  changeError.value = "";
  notice.value = "";
}
function cancelChange() {
  if (changing.value) return;
  changingUser.value = null;
  changeError.value = "";
}
function updateRole(userId: string, role: AdminUser["role"]) {
  if (!result.value) return;
  result.value = {
    ...result.value,
    items: result.value.items.map((user) =>
      user.id === userId ? { ...user, role } : user,
    ),
  };
}
async function confirmChange() {
  const user = changingUser.value;
  if (!user || changing.value || !canManage.value) return;
  const current = new AbortController();
  mutation = current;
  changing.value = true;
  changeError.value = "";
  try {
    if (user.role === "admin") {
      await adminApi.revokeAdministrator(user.id, current.signal);
      if (!alive || current.signal.aborted) return;
      updateRole(user.id, "user");
      notice.value = `已撤销 ${user.displayName || user.username} 的管理员权限。`;
    } else {
      const response = await adminApi.grantAdministrator(
        user.id,
        current.signal,
      );
      if (!alive || current.signal.aborted) return;
      if (
        !response.accessKey ||
        typeof response.accessKey !== "string" ||
        response.administrator?.id !== user.id ||
        response.administrator.role !== "admin"
      )
        throw new Error("授权响应不完整，请刷新列表确认该账号的权限状态。");
      updateRole(user.id, "admin");
      issuedKey.value = response;
      copyStatus.value = "";
    }
    changingUser.value = null;
    void load();
  } catch (cause) {
    if (alive && !current.signal.aborted)
      changeError.value =
        cause instanceof Error ? cause.message : "权限调整未完成，请稍后重试。";
  } finally {
    if (mutation === current) changing.value = false;
  }
}
function closeKey() {
  issuedKey.value = null;
  copyStatus.value = "";
}
async function copyKey() {
  const value = issuedKey.value;
  if (!value || copyBusy.value) return;
  copyBusy.value = true;
  try {
    await navigator.clipboard.writeText(value.accessKey);
    if (alive && issuedKey.value === value) copyStatus.value = "密钥已复制";
  } catch {
    if (alive && issuedKey.value === value)
      copyStatus.value = "复制未完成，请长按密钥手动复制。";
  } finally {
    copyBusy.value = false;
  }
}

async function load() {
  request?.abort();
  const current = new AbortController();
  request = current;
  loading.value = true;
  error.value = "";
  try {
    const response = await adminApi.users(
      {
        q: searchQuery.value,
        verification: verification.value,
        page: page.value,
        size: pageSize,
      },
      current.signal,
    );
    if (current.signal.aborted) return;
    if (page.value > 0 && page.value >= response.totalPages) {
      page.value = Math.max(0, response.totalPages - 1);
      return;
    }
    result.value = response;
  } catch (cause) {
    if (!current.signal.aborted)
      error.value =
        cause instanceof Error ? cause.message : "无法加载用户列表。";
  } finally {
    if (request === current) loading.value = false;
  }
}
function search() {
  clearTimeout(searchTimer);
  const value = searchDraft.value.trim();
  if (searchQuery.value === value) {
    if (page.value !== 0) page.value = 0;
    else void load();
    return;
  }
  page.value = 0;
  searchQuery.value = value;
}
function clearSearch() {
  searchDraft.value = "";
  search();
}
function resetFilters() {
  clearTimeout(searchTimer);
  searchDraft.value = "";
  searchQuery.value = "";
  verification.value = "all";
  page.value = 0;
}
watch(searchDraft, () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(search, 350);
});
watch(verification, () => {
  page.value = 0;
});
watch([page, searchQuery, verification], load, { immediate: true });
onBeforeUnmount(() => {
  alive = false;
  request?.abort();
  mutation?.abort();
  clearTimeout(searchTimer);
  issuedKey.value = null;
  changingUser.value = null;
  copyStatus.value = "";
});

const count = (value: number) => new Intl.NumberFormat("zh-CN").format(value);
function date(value: string | null) {
  if (!value) return "暂无活跃记录";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "时间暂不可用";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).format(parsed);
}
function initial(user: AdminUser) {
  return Array.from(user.displayName || user.username)
    .slice(0, 1)
    .join("")
    .toLocaleUpperCase();
}
</script>

<template>
  <div class="admin-page admin-users-page" :aria-busy="loading">
    <header class="admin-page-heading">
      <div>
        <p class="admin-eyebrow">账号与活跃</p>
        <h1>用户管理</h1>
      </div>
      <button
        type="button"
        class="admin-icon-button"
        aria-label="刷新用户列表"
        title="刷新用户列表"
        :disabled="loading"
        @click="load"
      >
        <RefreshCw :size="20" :class="{ 'admin-spin': loading }" />
      </button>
    </header>
    <p v-if="notice" class="admin-success-notice" role="status">
      <Check :size="17" />{{ notice }}
    </p>
    <section class="admin-card admin-users-card">
      <div class="admin-users-toolbar">
        <form class="admin-search" role="search" @submit.prevent="search">
          <Search :size="19" aria-hidden="true" /><label
            for="admin-user-search"
            class="admin-sr-only"
            >搜索用户</label
          ><input
            id="admin-user-search"
            v-model="searchDraft"
            type="search"
            placeholder="搜索用户名、昵称或邮箱"
            maxlength="80"
            autocomplete="off"
          /><button
            v-if="searchDraft"
            type="button"
            aria-label="清空搜索"
            class="admin-search-clear"
            @click="clearSearch"
          >
            <X :size="16" /></button
          ><button class="admin-search-submit" type="submit">搜索</button>
        </form>
        <div class="admin-user-filter">
          <label for="admin-user-verification" class="admin-sr-only"
            >邮箱验证状态</label
          ><select id="admin-user-verification" v-model="verification">
            <option value="all">全部用户</option>
            <option value="verified">邮箱已验证</option>
            <option value="pending">邮箱待验证</option>
          </select>
        </div>
      </div>
      <div class="admin-users-count">
        <span
          ><UsersRound :size="17" />{{
            result ? `共 ${count(result.total)} 位用户` : "注册用户"
          }}</span
        ><small>上海时区 · UTC+8</small>
      </div>

      <div v-if="error && result" class="admin-alert" role="alert">
        <span>{{ error }} 当前显示上次加载的结果。</span
        ><button type="button" @click="load">重试</button>
      </div>
      <AdminState
        v-if="loading && !result"
        kind="loading"
        title="正在读取用户列表"
      />
      <AdminState
        v-else-if="error && !result"
        kind="error"
        title="用户列表暂时无法加载"
        :message="error"
        @retry="load"
      />
      <template v-if="result">
        <div
          v-if="!result.items.length"
          class="admin-users-empty"
          role="status"
        >
          <span class="admin-empty-glyph"><UsersRound :size="28" /></span>
          <h2>
            {{
              searchQuery || verification !== "all"
                ? "没有找到匹配的用户"
                : "暂无注册用户"
            }}
          </h2>
          <p>
            {{
              searchQuery || verification !== "all"
                ? "试试其他关键词或筛选条件。"
                : "新注册的账号会显示在这里。"
            }}
          </p>
          <button
            v-if="searchQuery || verification !== 'all'"
            type="button"
            class="admin-button"
            @click="resetFilters"
          >
            清除筛选
          </button>
        </div>
        <template v-else>
          <div class="admin-user-table-wrap">
            <table
              class="admin-user-table"
              :class="{ 'admin-user-table--roles': canManage }"
              aria-label="注册用户"
            >
              <thead>
                <tr>
                  <th scope="col">用户</th>
                  <th scope="col">邮箱</th>
                  <th scope="col">验证状态</th>
                  <th scope="col">注册时间</th>
                  <th scope="col">最近活跃</th>
                  <th v-if="canManage" scope="col">管理权限</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="user in result.items" :key="user.id">
                  <td>
                    <div class="admin-user-identity">
                      <span class="admin-user-avatar" aria-hidden="true">{{
                        initial(user)
                      }}</span>
                      <div>
                        <strong :title="user.displayName || user.username">{{
                          user.displayName || user.username
                        }}</strong
                        ><small :title="'@' + user.username"
                          >@{{ user.username }}</small
                        >
                        <span
                          class="admin-role-badge"
                          :data-role="user.role || 'user'"
                          >{{ roleLabel(user) }}</span
                        >
                      </div>
                    </div>
                  </td>
                  <td class="admin-user-email" :title="user.email">
                    {{ user.email }}
                  </td>
                  <td>
                    <span
                      class="admin-status"
                      :class="user.emailVerified ? 'verified' : 'pending'"
                      ><Check v-if="user.emailVerified" :size="13" /><Clock3
                        v-else
                        :size="13"
                      />{{ user.emailVerified ? "已验证" : "待验证" }}</span
                    >
                  </td>
                  <td>
                    <time :datetime="user.createdAt">{{
                      date(user.createdAt)
                    }}</time>
                  </td>
                  <td>
                    <time
                      v-if="user.lastActiveAt"
                      :datetime="user.lastActiveAt"
                      >{{ date(user.lastActiveAt) }}</time
                    ><span v-else class="admin-muted">暂无活跃记录</span>
                  </td>
                  <td v-if="canManage" class="admin-user-permission">
                    <button
                      v-if="user.role !== 'super_admin'"
                      type="button"
                      class="admin-button admin-permission-button"
                      :class="{ 'admin-button-danger': user.role === 'admin' }"
                      :disabled="
                        changing ||
                        (!user.emailVerified && user.role !== 'admin')
                      "
                      :title="
                        !user.emailVerified && user.role !== 'admin'
                          ? '用户验证邮箱后才可授予管理员权限'
                          : undefined
                      "
                      :aria-label="`${user.role === 'admin' ? '撤销' : '授予'} ${user.displayName || user.username} 管理员权限`"
                      @click="prepareChange(user)"
                    >
                      <ShieldMinus v-if="user.role === 'admin'" :size="14" />
                      <ShieldPlus v-else :size="14" />
                      {{ user.role === "admin" ? "撤销权限" : "设为管理员" }}
                    </button>
                    <span v-else class="admin-muted">固定权限</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <ul class="admin-user-list" aria-label="注册用户">
            <li v-for="user in result.items" :key="user.id">
              <div class="admin-user-list-heading">
                <div class="admin-user-identity">
                  <span class="admin-user-avatar" aria-hidden="true">{{
                    initial(user)
                  }}</span>
                  <div>
                    <strong>{{ user.displayName || user.username }}</strong
                    ><small>@{{ user.username }}</small>
                  </div>
                </div>
                <span
                  class="admin-status"
                  :class="user.emailVerified ? 'verified' : 'pending'"
                  ><Check v-if="user.emailVerified" :size="13" /><Clock3
                    v-else
                    :size="13"
                  />{{ user.emailVerified ? "已验证" : "待验证" }}</span
                >
              </div>
              <p class="admin-user-list-email">{{ user.email }}</p>
              <dl>
                <div>
                  <dt>注册时间</dt>
                  <dd>
                    <time :datetime="user.createdAt">{{
                      date(user.createdAt)
                    }}</time>
                  </dd>
                </div>
                <div>
                  <dt>最近活跃</dt>
                  <dd>
                    <time
                      v-if="user.lastActiveAt"
                      :datetime="user.lastActiveAt"
                      >{{ date(user.lastActiveAt) }}</time
                    ><span v-else>暂无活跃记录</span>
                  </dd>
                </div>
              </dl>
              <div class="admin-user-role-row">
                <span class="admin-role-badge" :data-role="user.role || 'user'"
                  ><ShieldCheck
                    v-if="user.role !== 'user' && user.role"
                    :size="13"
                  />{{ roleLabel(user) }}</span
                >
                <button
                  v-if="canManage && user.role !== 'super_admin'"
                  type="button"
                  class="admin-button admin-permission-button"
                  :class="{ 'admin-button-danger': user.role === 'admin' }"
                  :disabled="
                    changing || (!user.emailVerified && user.role !== 'admin')
                  "
                  :aria-label="`${user.role === 'admin' ? '撤销' : '授予'} ${user.displayName || user.username} 管理员权限`"
                  @click="prepareChange(user)"
                >
                  <ShieldMinus v-if="user.role === 'admin'" :size="15" />
                  <ShieldPlus v-else :size="15" />
                  {{
                    user.role === "admin"
                      ? "撤销权限"
                      : user.emailVerified
                        ? "设为管理员"
                        : "需验证邮箱"
                  }}
                </button>
              </div>
            </li>
          </ul>
        </template>
        <footer class="admin-pagination" aria-label="用户列表分页">
          <span>{{
            result.total
              ? `第 ${result.page + 1} / ${Math.max(1, result.totalPages)} 页`
              : "共 0 位用户"
          }}</span>
          <div>
            <button
              type="button"
              class="admin-button"
              :disabled="loading || result.page <= 0"
              @click="page = result.page - 1"
            >
              <ChevronLeft :size="16" />上一页</button
            ><button
              type="button"
              class="admin-button"
              :disabled="loading || result.page + 1 >= result.totalPages"
              @click="page = result.page + 1"
            >
              下一页<ChevronRight :size="16" />
            </button>
          </div>
        </footer>
      </template>
    </section>
    <AdminDialog
      v-if="changingUser"
      :title="
        changingUser.role === 'admin' ? '撤销管理员权限' : '授予管理员权限'
      "
      :busy="changing"
      @close="cancelChange"
    >
      <div class="admin-dialog-account">
        <span class="admin-user-avatar" aria-hidden="true">{{
          initial(changingUser)
        }}</span>
        <div>
          <strong>{{
            changingUser.displayName || changingUser.username
          }}</strong>
          <small>{{ changingUser.email }}</small>
        </div>
      </div>
      <p v-if="changingUser.role === 'admin'">
        撤销后，该账号将立即失去后台访问权限，仍可正常使用聊天软件。
      </p>
      <p v-else>
        授权后可查看仪表盘、用户列表和系统信息，不能管理其他管理员。系统将生成该账号专属的管理员密钥。
      </p>
      <p v-if="changeError" class="admin-alert" role="alert">
        {{ changeError }}
      </p>
      <template #footer>
        <button
          type="button"
          class="admin-button"
          :disabled="changing"
          @click="cancelChange"
        >
          取消
        </button>
        <button
          type="button"
          class="admin-button"
          :class="
            changingUser.role === 'admin'
              ? 'admin-button-danger'
              : 'admin-button-primary'
          "
          :disabled="changing"
          @click="confirmChange"
        >
          <LoaderCircle v-if="changing" :size="16" class="admin-spin" />{{
            changing
              ? "正在处理…"
              : changingUser.role === "admin"
                ? "确认撤销"
                : "确认授权"
          }}
        </button>
      </template>
    </AdminDialog>
    <AdminDialog v-if="issuedKey" title="管理员密钥已生成" @close="closeKey">
      <span class="admin-key-symbol"><KeyRound :size="25" /></span>
      <p>
        <strong>{{
          issuedKey.administrator.displayName ||
          issuedKey.administrator.username
        }}</strong>
        已成为管理员。请将下方密钥交给本人，使用自己的软件账号、密码和此密钥登录后台。
      </p>
      <code class="admin-issued-key" tabindex="0">{{
        issuedKey.accessKey
      }}</code>
      <p class="admin-key-note">
        密钥仅显示这一次。请保存后再关闭；如遗失，需撤销权限后重新授权。
      </p>
      <p v-if="copyStatus" class="admin-key-copy-status" role="status">
        {{ copyStatus }}
      </p>
      <template #footer>
        <button
          type="button"
          class="admin-button"
          :disabled="copyBusy"
          @click="copyKey"
        >
          <Copy :size="16" />复制密钥
        </button>
        <button
          type="button"
          class="admin-button admin-button-primary"
          @click="closeKey"
        >
          已保存，关闭
        </button>
      </template>
    </AdminDialog>
  </div>
</template>
