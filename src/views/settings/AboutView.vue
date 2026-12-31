<script setup lang="ts">
import { computed, ref } from "vue";
import { Capacitor } from "@capacitor/core";
import { useRouter } from "vue-router";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  CircleHelp,
  FileText,
  Globe,
  Info,
  MessageSquareText,
  RefreshCw,
  Sparkles,
} from "lucide-vue-next";
import AppDialog from "../../components/AppDialog.vue";
import DshAttributionDialog from "../../components/DshAttributionDialog.vue";
import { APP_VERSION } from "../../core/app/version";
import { checkForUpdate, type UpdateCheck } from "../../core/app/update";
import { requestedUpdate } from "../../core/app/update-prompt";
import { LEGAL_OPERATOR } from "../../core/legal/documents";
import { navigateBack } from "../../core/platform/navigation";

const router = useRouter();
const website = "https://github.com/LUOYING-max/StellaTalk";
const year = new Date().getFullYear();
const checking = ref(false);
const update = ref<UpdateCheck>();
const updateStatus = ref("");
const introductionOpen = ref(false);
const attributionOpen = ref(false);
const updateLabel = computed(() =>
  checking.value
    ? "检查中…"
    : update.value?.updateAvailable
      ? `发现 ${update.value.latestVersion}`
      : "检查更新",
);
const features = [
  {
    title: "自定义 AI 伙伴",
    description: "设定伙伴的性格，在聊天中慢慢熟悉彼此。",
  },
  {
    title: "私聊与群聊",
    description: "和一位伙伴单独聊，也能让多个伙伴一起加入。",
  },
  {
    title: "分享日常动态",
    description: "发布日常、查看伙伴动态，在评论里继续交流。",
  },
  {
    title: "主题与会话宠物",
    description: "选择喜欢的外观，为聊天搭配会话宠物。",
  },
];

function openExternal(url: string) {
  window.open(
    url,
    Capacitor.isNativePlatform() ? "_system" : "_blank",
    "noopener,noreferrer",
  );
}
async function checkUpdate() {
  if (checking.value) return;
  checking.value = true;
  updateStatus.value = "";
  update.value = undefined;
  try {
    const result = await checkForUpdate();
    update.value = result;
    updateStatus.value = result.updateAvailable
      ? `发现新版本 ${result.latestVersion}（当前 ${result.currentVersion}）`
      : `已是最新版本（${result.currentVersion}）`;
    if (
      result.updateAvailable &&
      result.downloadUrl &&
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === "android"
    )
      requestedUpdate.value = result;
  } catch (error) {
    updateStatus.value =
      error instanceof Error ? error.message : "检查更新失败，请稍后重试。";
  } finally {
    checking.value = false;
  }
}
function openHelp() {
  window.dispatchEvent(new Event("stellatalk:onboarding"));
}
</script>

<template>
  <section class="about-page" aria-labelledby="about-title">
    <header class="about-navigation">
      <button
        type="button"
        class="about-back"
        aria-label="返回设置"
        @click="navigateBack(router)"
      >
        <ArrowLeft :size="22" />
      </button>
      <h1 id="about-title">关于樱绊</h1>
      <span aria-hidden="true"></span>
    </header>

    <div class="about-hero">
      <img
        class="about-logo"
        src="/favicon.png"
        alt="樱绊应用图标"
        width="128"
        height="128"
      />
      <h2>樱绊</h2>
    </div>

    <div class="about-information" aria-label="应用信息与服务">
      <div class="about-row about-version">
        <Info :size="21" aria-hidden="true" />
        <span>当前版本</span>
        <span class="about-value">V {{ APP_VERSION }}</span>
      </div>
      <button
        type="button"
        class="about-row"
        :disabled="checking"
        @click="checkUpdate"
      >
        <RefreshCw
          :size="21"
          :class="{ 'is-checking': checking }"
          aria-hidden="true"
        />
        <span>版本更新</span>
        <span
          class="about-value"
          :class="{ 'has-update': update?.updateAvailable }"
          >{{ updateLabel }}</span
        >
        <ChevronRight :size="19" aria-hidden="true" />
      </button>
      <button type="button" class="about-row" @click="introductionOpen = true">
        <FileText :size="21" aria-hidden="true" />
        <span>功能介绍</span>
        <ChevronRight :size="19" aria-hidden="true" />
      </button>
      <a
        class="about-row"
        :href="website"
        target="_blank"
        rel="noopener noreferrer"
        @click.prevent="openExternal(website)"
      >
        <Globe :size="21" aria-hidden="true" />
        <span>项目仓库</span>
        <ChevronRight :size="19" aria-hidden="true" />
      </a>
      <RouterLink class="about-row" to="/chats/official-feedback">
        <MessageSquareText :size="21" aria-hidden="true" />
        <span>反馈</span>
        <ChevronRight :size="19" aria-hidden="true" />
      </RouterLink>
      <button type="button" class="about-row" @click="openHelp">
        <CircleHelp :size="21" aria-hidden="true" />
        <span>帮助</span>
        <span class="about-value">新手引导</span>
        <ChevronRight :size="19" aria-hidden="true" />
      </button>
    </div>

    <div v-if="updateStatus" class="about-update-status" role="status">
      <p>{{ updateStatus }}</p>
      <div
        v-if="update?.downloadUrl || update?.releaseNotesUrl"
        class="about-update-actions"
      >
        <button
          v-if="update?.updateAvailable && update.downloadUrl"
          type="button"
          @click="openExternal(update.downloadUrl)"
        >
          下载更新<ArrowUpRight :size="14" />
        </button>
        <button
          v-if="update?.releaseNotesUrl"
          type="button"
          @click="openExternal(update.releaseNotesUrl)"
        >
          更新说明<ArrowUpRight :size="14" />
        </button>
      </div>
    </div>

    <footer class="about-footer">
      <nav aria-label="协议与隐私">
        <RouterLink :to="{ path: '/legal/terms', query: { from: 'about' } }"
          >用户协议</RouterLink
        >
        <span aria-hidden="true">｜</span>
        <RouterLink :to="{ path: '/legal/privacy', query: { from: 'about' } }"
          >隐私政策</RouterLink
        >
        <span aria-hidden="true">｜</span>
        <button
          type="button"
          class="about-attribution-link"
          @click="attributionOpen = true"
        >
          功能说明与致谢
        </button>
      </nav>
      <p>{{ LEGAL_OPERATOR }}</p>
      <p>Copyright © {{ year }} 樱绊</p>
      <a
        href="https://www.apache.org/licenses/LICENSE-2.0"
        target="_blank"
        rel="noopener noreferrer"
      >Apache License 2.0</a>
    </footer>

    <AppDialog
      v-if="introductionOpen"
      title="功能介绍"
      @close="introductionOpen = false"
    >
      <div class="about-features">
        <div
          v-for="feature in features"
          :key="feature.title"
          class="about-feature"
        >
          <Sparkles :size="18" aria-hidden="true" />
          <div>
            <h3>{{ feature.title }}</h3>
            <p>{{ feature.description }}</p>
          </div>
        </div>
        <p class="about-feature-note">
          AI 对话需配置相应服务；可用功能以当前版本与实际设置为准。
        </p>
      </div>
    </AppDialog>
    <DshAttributionDialog
      v-if="attributionOpen"
      @close="attributionOpen = false"
    />
  </section>
</template>

<style scoped>
.about-page {
  position: relative;
  isolation: isolate;
  width: min(760px, 100%);
  min-height: 100%;
  margin: 0 auto;
  padding: 12px 22px max(30px, env(safe-area-inset-bottom));
  color: var(--ink);
}
.about-page::before {
  position: absolute;
  z-index: -1;
  top: -40px;
  right: 0;
  left: 0;
  height: 450px;
  background:
    radial-gradient(ellipse at 25% 35%, #82b8ef52, transparent 58%),
    radial-gradient(ellipse at 68% 12%, #e4a7d94d, transparent 55%),
    radial-gradient(ellipse at 74% 49%, #a8d9ee33, transparent 60%);
  content: "";
  pointer-events: none;
}
.about-navigation {
  display: grid;
  grid-template-columns: 40px 1fr 40px;
  align-items: center;
}
.about-navigation h1 {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  text-align: center;
}
.about-back {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--ink);
  cursor: pointer;
}
.about-back:hover {
  background: var(--surface-hover);
}
.about-hero {
  display: grid;
  justify-items: center;
  gap: 20px;
  padding: 34px 0 38px;
}
.about-logo {
  width: 128px;
  height: 128px;
  object-fit: contain;
  border-radius: 30px;
  box-shadow: 0 12px 36px #45658915;
}
.about-hero h2 {
  margin: 0;
  color: var(--ink);
  font-size: 36px;
  font-weight: 500;
  letter-spacing: 0.12em;
  text-indent: 0.12em;
}
.about-information {
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 22px;
  background: var(--panel);
}
.about-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 15px;
  width: 100%;
  min-height: 64px;
  padding: 17px 22px;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: calc(15px * var(--ui-font-scale, 1));
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.about-row + .about-row::before {
  position: absolute;
  top: 0;
  right: 22px;
  left: 58px;
  height: 1px;
  background: var(--line);
  content: "";
}
.about-row > svg {
  flex-shrink: 0;
}
.about-row > span:first-of-type {
  flex: 1;
  min-width: 0;
}
.about-row > svg:last-child:not(:first-child) {
  color: var(--muted);
  margin-left: -5px;
}
.about-row:not(.about-version):hover:not(:disabled) {
  background: var(--surface-hover);
}
.about-row:focus-visible,
.about-back:focus-visible,
.about-footer a:focus-visible,
.about-attribution-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -3px;
}
.about-row:disabled {
  cursor: wait;
}
.about-version {
  cursor: default;
}
.about-value {
  flex-shrink: 0;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  font-variant-numeric: tabular-nums;
}
.about-value.has-update {
  color: var(--accent);
}
.about-update-status {
  margin: 16px 8px 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.7;
}
.about-update-status p {
  margin: 0;
}
.about-update-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin-top: 7px;
}
.about-update-actions button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  font: inherit;
  cursor: pointer;
}
.about-footer {
  display: grid;
  justify-items: center;
  gap: 9px;
  padding: 38px 0 0;
  color: var(--muted);
  font-size: 11px;
  text-align: center;
}
.about-footer nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-bottom: 5px;
}
.about-footer nav a {
  color: var(--accent);
}
.about-footer a {
  text-decoration: none;
}
.about-footer a:hover {
  text-decoration: underline;
}
.about-attribution-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  cursor: pointer;
}
.about-attribution-link:hover {
  text-decoration: underline;
}
.about-footer p {
  margin: 0;
}
.about-features {
  display: grid;
  gap: 22px;
  max-width: 480px;
  padding: 8px 0;
}
.about-feature {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}
.about-feature > svg {
  flex-shrink: 0;
  margin-top: 3px;
  color: var(--accent);
}
.about-feature h3 {
  margin: 0 0 5px;
  font-size: 14px;
  font-weight: 600;
}
.about-feature p,
.about-feature-note {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.8;
}
.about-feature-note {
  padding-top: 10px;
  border-top: 1px solid var(--line);
}
.is-checking {
  animation: about-spin 1.2s linear infinite;
}
@keyframes about-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .is-checking {
    animation: none;
  }
}
@media (max-width: 480px) {
  .about-page {
    padding: 6px 16px max(28px, env(safe-area-inset-bottom));
  }
  .about-hero {
    gap: 18px;
    padding: 28px 0 30px;
  }
  .about-logo {
    width: 112px;
    height: 112px;
    border-radius: 27px;
  }
  .about-hero h2 {
    font-size: 32px;
  }
  .about-row {
    min-height: 61px;
    gap: 13px;
    padding: 16px 17px;
  }
  .about-row + .about-row::before {
    right: 17px;
    left: 51px;
  }
  .about-footer {
    padding-top: 30px;
  }
}
</style>
