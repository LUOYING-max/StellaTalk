<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import {
  Activity,
  CalendarDays,
  Clock3,
  Database,
  Globe2,
  Layers3,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-vue-next";
import { adminApi } from "../api";
import type { AdminOverview } from "../types";
import AdminState from "../components/AdminState.vue";
import {
  ADMIN_VERSION,
  adminUpdateChecking,
  adminUpdateMessage,
  requestAdminUpdateCheck,
} from "../update";
import { isInAppUpdateSupported } from "../../core/platform/app-updater";

const adminApk =
  import.meta.env.VITE_ADMIN_STANDALONE === "true" && isInAppUpdateSupported();

const overview = ref<AdminOverview | null>(null);
const loading = ref(false);
const error = ref("");
let request: AbortController | undefined;
async function load() {
  request?.abort();
  const current = new AbortController();
  request = current;
  loading.value = true;
  error.value = "";
  try {
    const result = await adminApi.overview(7, current.signal);
    if (!current.signal.aborted) overview.value = result;
  } catch (cause) {
    if (!current.signal.aborted)
      error.value =
        cause instanceof Error ? cause.message : "无法读取系统信息。";
  } finally {
    if (request === current) loading.value = false;
  }
}
onMounted(load);
onBeforeUnmount(() => request?.abort());

const count = (value: number) => new Intl.NumberFormat("zh-CN").format(value);
function date(value: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "时间暂不可用";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).format(parsed);
}
function duration(seconds: number) {
  const minutes = Math.max(0, Math.floor(seconds / 60));
  if (minutes < 1) return "不足 1 分钟";
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  return hours < 24
    ? `${hours} 小时 ${minutes % 60} 分钟`
    : `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
}
</script>

<template>
  <div class="admin-page admin-system-page" :aria-busy="loading">
    <header class="admin-page-heading">
      <div>
        <p class="admin-eyebrow">服务与统计</p>
        <h1>系统信息</h1>
      </div>
      <button
        type="button"
        class="admin-icon-button"
        aria-label="刷新系统信息"
        title="刷新系统信息"
        :disabled="loading"
        @click="load"
      >
        <RefreshCw :size="20" :class="{ 'admin-spin': loading }" />
      </button>
    </header>
    <AdminState
      v-if="loading && !overview"
      kind="loading"
      title="正在读取系统信息"
    />
    <AdminState
      v-else-if="error && !overview"
      kind="error"
      title="系统信息暂时无法加载"
      :message="error"
      @retry="load"
    />
    <section
      v-if="adminApk"
      class="admin-card"
      aria-labelledby="admin-update-heading"
    >
      <header class="admin-card-heading">
        <h2 id="admin-update-heading"><ShieldCheck :size="21" />管理端更新</h2>
        <button
          class="admin-button"
          :disabled="adminUpdateChecking"
          @click="requestAdminUpdateCheck"
        >
          <RefreshCw
            :size="16"
            :class="{ 'admin-spin': adminUpdateChecking }"
          />{{ adminUpdateChecking ? "正在检查…" : "检查更新" }}
        </button>
      </header>
      <p class="admin-muted">
        当前管理端版本 {{ ADMIN_VERSION.version }}（{{
          ADMIN_VERSION.versionCode
        }}）
      </p>
      <p v-if="adminUpdateMessage" role="status">{{ adminUpdateMessage }}</p>
    </section>
    <template v-if="overview">
      <div v-if="error" class="admin-alert" role="alert">
        <span>{{ error }} 当前显示上次加载的数据。</span
        ><button type="button" @click="load">重试</button>
      </div>
      <section
        class="admin-card admin-system-hero"
        aria-labelledby="admin-service-heading"
      >
        <div class="admin-system-hero-content">
          <header class="admin-card-heading">
            <h2 id="admin-service-heading"><Server :size="22" />服务状态</h2>
            <span class="admin-status success"><i></i>运行中</span>
          </header>
          <p class="admin-system-uptime">
            {{ duration(overview.runtime.uptimeSeconds) }}
          </p>
          <p class="admin-muted">
            自 {{ date(overview.runtime.startedAt) }} 启动
          </p>
        </div>
        <div class="admin-system-hero-icon" aria-hidden="true">
          <Activity :size="62" :stroke-width="1.35" />
        </div>
      </section>
      <div class="admin-system-grid">
        <section class="admin-card" aria-labelledby="admin-environment-heading">
          <header class="admin-card-heading">
            <h2 id="admin-environment-heading">
              <Layers3 :size="21" />运行信息
            </h2>
          </header>
          <dl class="admin-info-list">
            <div>
              <dt><Server :size="17" />后端版本</dt>
              <dd>{{ overview.runtime.version }}</dd>
            </div>
            <div>
              <dt><Globe2 :size="17" />统计时区</dt>
              <dd>{{ overview.timezone }}</dd>
            </div>
            <div>
              <dt><Clock3 :size="17" />数据更新时间</dt>
              <dd>{{ date(overview.generatedAt) }}</dd>
            </div>
            <div>
              <dt><ShieldCheck :size="17" />有效登录会话</dt>
              <dd>{{ count(overview.activeSessions) }}</dd>
            </div>
          </dl>
          <p class="admin-card-note">
            有效会话指未过期、未撤销的登录会话，不等同于当前在线人数。
          </p>
        </section>
        <section
          class="admin-card"
          aria-labelledby="admin-account-metadata-heading"
        >
          <header class="admin-card-heading">
            <h2 id="admin-account-metadata-heading">
              <Database :size="21" />账号数据
            </h2>
          </header>
          <dl class="admin-info-list">
            <div>
              <dt>累计注册</dt>
              <dd>{{ count(overview.totalUsers) }} 人</dd>
            </div>
            <div>
              <dt>已验证邮箱</dt>
              <dd>{{ count(overview.verifiedUsers) }} 人</dd>
            </div>
            <div>
              <dt>待验证邮箱</dt>
              <dd>{{ count(overview.pendingVerificationUsers) }} 人</dd>
            </div>
            <div>
              <dt>30 日活跃</dt>
              <dd>{{ count(overview.activeUsers30d) }} 人</dd>
            </div>
          </dl>
        </section>
      </div>
      <section
        class="admin-card admin-definitions"
        aria-labelledby="admin-definitions-heading"
      >
        <header class="admin-card-heading">
          <h2 id="admin-definitions-heading">
            <CalendarDays :size="21" />统计口径
          </h2>
        </header>
        <dl class="admin-definition-list">
          <div>
            <dt>注册人数</dt>
            <dd>后端账号总数，包含尚未完成邮箱验证的账号。</dd>
          </div>
          <div>
            <dt>活跃人数</dt>
            <dd>
              统计期内有已认证访问的去重用户数；7 日和 30 日范围均包含今天。
            </dd>
          </div>
          <div>
            <dt>每日边界</dt>
            <dd>以 Asia/Shanghai 时区的自然日划分。</dd>
          </div>
          <div>
            <dt>历史活跃</dt>
            <dd>活跃记录从启用统计后开始生成，不会用注册时间回填历史访问。</dd>
          </div>
        </dl>
      </section>
      <div class="admin-access-note">
        <ShieldCheck :size="19" />
        <p>后台仅供已授权的管理员访问，不展示用户聊天内容、密码或服务密钥。</p>
      </div>
    </template>
  </div>
</template>
