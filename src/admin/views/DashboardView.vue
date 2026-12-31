<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import {
  Activity,
  ArrowUpRight,
  CalendarDays,
  CircleCheck,
  Clock3,
  RefreshCw,
  Server,
  ShieldCheck,
  UserPlus,
  UsersRound,
} from "lucide-vue-next";
import { RouterLink } from "vue-router";
import { adminApi } from "../api";
import type { AdminOverview } from "../types";
import AdminState from "../components/AdminState.vue";
import UserTrendChart from "../components/UserTrendChart.vue";

const days = ref<7 | 30>(7);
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
    const result = await adminApi.overview(days.value, current.signal);
    if (!current.signal.aborted) overview.value = result;
  } catch (cause) {
    if (!current.signal.aborted)
      error.value = cause instanceof Error ? cause.message : "无法加载概览。";
  } finally {
    if (request === current) loading.value = false;
  }
}
watch(days, load, { immediate: true });
onBeforeUnmount(() => request?.abort());

const metrics = computed(() =>
  overview.value
    ? [
        {
          label: "累计注册",
          value: overview.value.totalUsers,
          icon: UsersRound,
          accent: true,
          detail: "全部注册用户",
        },
        {
          label: "今日新增",
          value: overview.value.newUsersToday,
          icon: UserPlus,
          accent: false,
          detail: "今日注册用户",
        },
        {
          label: "今日活跃",
          value: overview.value.activeUsersToday,
          icon: Activity,
          accent: false,
          detail: "今日去重人数",
        },
        {
          label: "7 日活跃",
          value: overview.value.activeUsers7d,
          icon: CalendarDays,
          accent: false,
          detail: "近 7 日去重人数",
        },
      ]
    : [],
);
const verifiedPercent = computed(() => {
  if (!overview.value?.totalUsers) return 0;
  return Math.min(
    100,
    Math.max(
      0,
      (overview.value.verifiedUsers / overview.value.totalUsers) * 100,
    ),
  );
});
const count = (value: number) => new Intl.NumberFormat("zh-CN").format(value);
function updated(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "更新时间暂不可用";
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Shanghai",
    hour12: false,
  }).format(date);
}
function duration(seconds: number) {
  const minutes = Math.max(0, Math.floor(seconds / 60));
  if (minutes < 1) return "不足 1 分钟";
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时 ${minutes % 60} 分钟`;
  return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
}
</script>

<template>
  <div class="admin-page admin-dashboard" :aria-busy="loading">
    <header class="admin-page-heading">
      <div>
        <p class="admin-eyebrow">管理总览</p>
        <h1>仪表盘</h1>
      </div>
      <button
        type="button"
        class="admin-icon-button"
        aria-label="刷新概览"
        title="刷新概览"
        :disabled="loading"
        @click="load"
      >
        <RefreshCw :size="20" :class="{ 'admin-spin': loading }" />
      </button>
    </header>
    <AdminState
      v-if="loading && !overview"
      kind="loading"
      title="正在读取运行数据"
    />
    <AdminState
      v-else-if="error && !overview"
      kind="error"
      title="概览暂时无法加载"
      :message="error"
      @retry="load"
    />
    <template v-if="overview">
      <div v-if="error" class="admin-alert" role="alert">
        <span>{{ error }} 当前显示上次加载的数据。</span
        ><button type="button" @click="load">重试</button>
      </div>
      <section class="admin-metrics" aria-label="核心用户指标">
        <article
          v-for="metric in metrics"
          :key="metric.label"
          class="admin-card admin-metric"
          :class="{ 'admin-metric-featured': metric.accent }"
        >
          <div class="admin-metric-heading">
            <span class="admin-metric-icon"
              ><component :is="metric.icon" :size="20"
            /></span>
            <h2>{{ metric.label }}</h2>
          </div>
          <p class="admin-metric-value">
            {{ count(metric.value) }}<span>人</span>
          </p>
          <p class="admin-metric-detail">{{ metric.detail }}</p>
        </article>
      </section>

      <div class="admin-overview-grid">
        <section
          class="admin-card admin-trend-card"
          aria-labelledby="admin-trend-heading"
        >
          <header class="admin-card-heading">
            <h2 id="admin-trend-heading"><Activity :size="21" />用户趋势</h2>
            <div
              class="admin-segmented"
              role="group"
              aria-label="趋势统计时间范围"
            >
              <button
                type="button"
                :class="{ selected: days === 7 }"
                :aria-pressed="days === 7"
                @click="days = 7"
              >
                7 天</button
              ><button
                type="button"
                :class="{ selected: days === 30 }"
                :aria-pressed="days === 30"
                @click="days = 30"
              >
                30 天
              </button>
            </div>
          </header>
          <div class="admin-chart-legend">
            <span><i class="registered"></i>新增注册</span
            ><span><i class="active"></i>活跃用户</span><small>人</small>
          </div>
          <UserTrendChart :series="overview.series" />
          <p class="admin-card-note">按上海时区自然日统计</p>
        </section>

        <section
          class="admin-card admin-runtime-card"
          aria-labelledby="admin-runtime-heading"
        >
          <header class="admin-card-heading">
            <h2 id="admin-runtime-heading"><Server :size="21" />服务状态</h2>
            <span class="admin-status success"><i></i>运行中</span>
          </header>
          <div class="admin-runtime-visual" aria-hidden="true">
            <Activity :size="41" :stroke-width="1.5" />
          </div>
          <p class="admin-runtime-caption">已连续运行</p>
          <p class="admin-runtime-duration">
            {{ duration(overview.runtime.uptimeSeconds) }}
          </p>
          <dl class="admin-compact-facts">
            <div>
              <dt>服务版本</dt>
              <dd>{{ overview.runtime.version }}</dd>
            </div>
            <div>
              <dt>有效登录会话</dt>
              <dd>{{ count(overview.activeSessions) }}</dd>
            </div>
          </dl>
          <RouterLink class="admin-text-link" to="/system"
            >查看系统信息<ArrowUpRight :size="15"
          /></RouterLink>
        </section>
      </div>

      <section
        class="admin-card admin-account-summary"
        aria-labelledby="admin-accounts-heading"
      >
        <header class="admin-card-heading">
          <h2 id="admin-accounts-heading">
            <ShieldCheck :size="21" />账号概况
          </h2>
          <RouterLink class="admin-text-link" to="/users"
            >查看用户<ArrowUpRight :size="15"
          /></RouterLink>
        </header>
        <div class="admin-verification-layout">
          <div class="admin-verification-total">
            <span>邮箱验证率</span
            ><strong>{{ Math.round(verifiedPercent) }}<small>%</small></strong>
            <div
              class="admin-progress"
              role="progressbar"
              aria-label="邮箱验证率"
              :aria-valuenow="Math.round(verifiedPercent)"
              aria-valuemin="0"
              aria-valuemax="100"
            >
              <span :style="{ width: verifiedPercent + '%' }"></span>
            </div>
          </div>
          <div class="admin-summary-fact">
            <span><CircleCheck :size="17" />已验证邮箱</span
            ><strong
              >{{ count(overview.verifiedUsers) }}<small>人</small></strong
            >
          </div>
          <div class="admin-summary-fact">
            <span><Clock3 :size="17" />待验证邮箱</span
            ><strong
              >{{ count(overview.pendingVerificationUsers)
              }}<small>人</small></strong
            >
          </div>
          <div class="admin-summary-fact">
            <span><CalendarDays :size="17" />30 日活跃</span
            ><strong
              >{{ count(overview.activeUsers30d) }}<small>人</small></strong
            >
          </div>
        </div>
      </section>
      <p class="admin-updated-at">
        <span class="admin-live-dot"></span>数据更新于
        {{ updated(overview.generatedAt) }}
      </p>
    </template>
  </div>
</template>
