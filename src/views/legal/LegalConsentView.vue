<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ArrowRight, FileText, ShieldCheck } from "lucide-vue-next";
import { authState, logoutAccount } from "../../core/auth/session";
import { LEGAL_DOCUMENTS } from "../../core/legal/documents";
import { recordLegalConsent } from "../../core/legal/consent";

const router = useRouter();
const route = useRoute();
const onboardingQuery = computed(() =>
  route.query.onboarding === "1" ? { onboarding: "1" } : {},
);
const legalQuery = computed(() => ({
  from: "consent",
  ...onboardingQuery.value,
}));
const agreed = ref(false);
const busy = ref(false);
const error = ref("");
let active = true;
let revision = 0;
const signedIn = computed(
  () => authState.status === "authenticated" && Boolean(authState.user?.id),
);
function scope() {
  return { id: authState.user?.id, token: authState.accessToken, revision };
}
function current(snapshot: ReturnType<typeof scope>) {
  return (
    active &&
    signedIn.value &&
    snapshot.id === authState.user?.id &&
    snapshot.token === authState.accessToken &&
    snapshot.revision === revision
  );
}
function reset() {
  revision++;
  agreed.value = false;
  busy.value = false;
  error.value = "";
}
async function accept() {
  if (busy.value || !signedIn.value) return;
  if (!agreed.value) {
    error.value = "请先阅读并勾选同意《用户协议》和《隐私政策》。";
    return;
  }
  const snapshot = scope();
  busy.value = true;
  error.value = "";
  try {
    await recordLegalConsent(snapshot.id!);
    if (current(snapshot))
      await router.replace({ path: "/chats", query: onboardingQuery.value });
  } catch (cause) {
    if (current(snapshot))
      error.value =
        cause instanceof Error ? cause.message : "协议确认未能保存，请重试。";
  } finally {
    if (current(snapshot)) busy.value = false;
  }
}
async function decline() {
  if (busy.value || !signedIn.value) return;
  const snapshot = scope();
  busy.value = true;
  error.value = "";
  try {
    await logoutAccount();
    if (
      active &&
      authState.status !== "authenticated" &&
      !authState.accessToken
    )
      await router.replace("/login");
  } catch (cause) {
    if (
      active &&
      authState.status !== "authenticated" &&
      !authState.accessToken
    )
      await router.replace("/login");
    else if (current(snapshot))
      error.value =
        cause instanceof Error ? cause.message : "暂时无法退出，请重试。";
  } finally {
    if (current(snapshot)) busy.value = false;
  }
}
watch(
  () => [
    authState.status,
    authState.user?.id,
    authState.accessToken,
    route.fullPath,
  ],
  reset,
);
onBeforeUnmount(() => {
  active = false;
  revision++;
});
</script>

<template>
  <main class="legal-consent-page">
    <section class="consent-card" aria-labelledby="legal-consent-title">
      <span class="consent-brand">樱绊</span>
      <span class="consent-symbol" aria-hidden="true"
        ><ShieldCheck :size="29" :stroke-width="1.6"
      /></span>
      <h1 id="legal-consent-title">使用前，请阅读协议</h1>
      <p class="consent-intro">
        请阅读以下文件，了解服务规则和个人信息的处理方式，再决定是否继续使用。
      </p>
      <nav class="consent-documents" aria-label="阅读协议全文">
        <RouterLink
          :to="{ path: '/legal/terms', query: legalQuery }"
          @click="agreed = false"
        >
          <FileText :size="22" /><span
            ><strong>{{ LEGAL_DOCUMENTS.terms.title }}</strong
            ><small>查看完整服务规则</small></span
          ><ArrowRight :size="18" />
        </RouterLink>
        <RouterLink
          :to="{ path: '/legal/privacy', query: legalQuery }"
          @click="agreed = false"
        >
          <ShieldCheck :size="22" /><span
            ><strong>{{ LEGAL_DOCUMENTS.privacy.title }}</strong
            ><small>了解个人信息如何处理</small></span
          ><ArrowRight :size="18" />
        </RouterLink>
      </nav>
      <label class="consent-choice">
        <input
          v-model="agreed"
          type="checkbox"
          :disabled="busy || !signedIn"
          aria-label="我已阅读并同意用户协议和隐私政策"
        />
        <span>我已阅读并同意《用户协议》和《隐私政策》</span>
      </label>
      <p v-if="error" class="consent-error" role="alert">{{ error }}</p>
      <button
        class="consent-accept"
        type="button"
        :disabled="!agreed || busy || !signedIn"
        @click="accept"
      >
        {{ busy ? "正在处理…" : "同意并继续" }}
      </button>
      <button
        class="consent-decline"
        type="button"
        :disabled="busy || !signedIn"
        @click="decline"
      >
        暂不同意，退出登录
      </button>
    </section>
  </main>
</template>

<style scoped>
.legal-consent-page {
  display: flex;
  height: 100%;
  overflow-y: auto;
  padding: max(32px, env(safe-area-inset-top)) 20px
    max(32px, env(safe-area-inset-bottom));
  background: var(--panel);
  color: var(--ink);
  touch-action: pan-y;
}
.consent-card {
  width: 100%;
  max-width: 440px;
  margin: auto;
  padding: 20px 0;
}
.consent-brand {
  display: block;
  margin-bottom: 34px;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.4px;
}
.consent-symbol {
  display: grid;
  place-items: center;
  width: 60px;
  height: 60px;
  margin-bottom: 20px;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: var(--soft);
}
.consent-card h1 {
  font-size: 25px;
  letter-spacing: -0.4px;
}
.consent-intro {
  margin-top: 14px;
  color: var(--muted);
  font-size: 15px;
  line-height: 1.8;
}
.consent-documents {
  display: grid;
  gap: 12px;
  margin-top: 28px;
}
.consent-documents a {
  display: flex;
  align-items: center;
  gap: 13px;
  min-height: 82px;
  padding: 15px 16px;
  border: 1px solid var(--line);
  border-radius: 16px;
}
.consent-documents a > span {
  display: grid;
  gap: 6px;
  flex: 1;
  min-width: 0;
}
.consent-documents strong {
  font-size: 16px;
  font-weight: 600;
}
.consent-documents small {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}
.consent-choice {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  margin: 24px 0 20px;
  padding: 8px 0;
  font-size: 14px;
  line-height: 1.8;
  cursor: pointer;
}
.consent-choice input {
  flex: none;
  width: 19px;
  height: 19px;
  min-height: 0;
  margin: 3px 0 0;
  accent-color: var(--ink);
}
.consent-error {
  margin-bottom: 14px;
  color: var(--danger);
  font-size: 13px;
  line-height: 1.7;
}
.consent-accept,
.consent-decline {
  display: block;
  width: 100%;
  min-height: 48px;
  padding: 12px 16px;
  border: 1px solid var(--line);
  border-radius: 24px;
  font-size: 14px;
}
.consent-accept {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--panel);
  font-weight: 600;
}
.consent-decline {
  margin-top: 10px;
  border-color: transparent;
  background: transparent;
  color: var(--muted);
}
@media (max-width: 360px) {
  .consent-card h1 {
    font-size: 23px;
  }
  .consent-brand {
    margin-bottom: 26px;
  }
  .consent-documents a {
    padding-inline: 13px;
  }
}
</style>
