<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { ArrowLeft, ArrowUp } from "lucide-vue-next";
import { LEGAL_DOCUMENTS } from "../../core/legal/documents";

const route = useRoute();
const page = ref<HTMLElement>();
const kind = computed(() =>
  route.meta.legalDocument === "privacy" ? "privacy" : "terms",
);
const document = computed(() => LEGAL_DOCUMENTS[kind.value]);
const from = computed(() => {
  const value = route.query.from;
  return value === "consent" || value === "settings" || value === "about"
    ? value
    : "login";
});
const onboardingQuery = computed(() =>
  route.query.onboarding === "1" ? { onboarding: "1" } : {},
);
const legalQuery = computed(() => ({
  from: from.value,
  ...onboardingQuery.value,
}));
const backPath = computed(() => ({
  path: {
    login: "/login",
    consent: "/legal/consent",
    settings: "/settings/data",
    about: "/settings/about",
  }[from.value],
  query: onboardingQuery.value,
}));
const backLabel = computed(
  () =>
    ({
      login: "返回登录",
      consent: "返回协议确认",
      settings: "返回设置",
      about: "返回关于樱绊",
    })[from.value],
);
function scrollToSection(id: string) {
  const section = page.value?.querySelector<HTMLElement>(
    `[data-section-id="${id}"]`,
  );
  section?.scrollIntoView?.({ block: "start", behavior: "smooth" });
}
function top() {
  page.value?.scrollTo?.({ top: 0, behavior: "smooth" });
}
watch(
  () => kind.value,
  () => page.value?.scrollTo?.({ top: 0 }),
);
</script>

<template>
  <main ref="page" class="legal-document-page">
    <div class="legal-reading">
      <header class="legal-navigation">
        <RouterLink :to="backPath" :aria-label="backLabel" class="legal-back">
          <ArrowLeft :size="19" /><span>{{ backLabel }}</span>
        </RouterLink>
        <span class="legal-brand">樱绊</span>
      </header>
      <article :aria-labelledby="`legal-${kind}-title`">
        <div class="legal-heading">
          <p class="legal-eyebrow">樱绊 · 服务与隐私</p>
          <h1 :id="`legal-${kind}-title`">{{ document.title }}</h1>
          <p class="legal-version">
            版本：{{ document.version
            }}<span>生效日期：{{ document.effectiveDate }}</span>
          </p>
          <p class="legal-summary">{{ document.summary }}</p>
        </div>
        <nav class="legal-toc" aria-label="协议目录">
          <h2>目录</h2>
          <ol>
            <li v-for="section in document.sections" :key="section.id">
              <a
                :href="`#legal-section-${section.id}`"
                @click.prevent="scrollToSection(section.id)"
                >{{ section.title }}</a
              >
            </li>
          </ol>
        </nav>
        <section
          v-for="section in document.sections"
          :id="`legal-section-${section.id}`"
          :key="section.id"
          :data-section-id="section.id"
          class="legal-section"
          :aria-labelledby="`legal-heading-${section.id}`"
        >
          <h2 :id="`legal-heading-${section.id}`">{{ section.title }}</h2>
          <p v-for="(paragraph, index) in section.paragraphs" :key="index">
            {{ paragraph }}
          </p>
          <ul v-if="section.bullets?.length">
            <li v-for="(bullet, index) in section.bullets" :key="index">
              {{ bullet }}
            </li>
          </ul>
        </section>
      </article>
      <footer class="legal-footer">
        <RouterLink
          :to="{
            path: kind === 'terms' ? '/legal/privacy' : '/legal/terms',
            query: legalQuery,
          }"
          >{{ kind === "terms" ? "查看隐私政策" : "查看用户协议" }}</RouterLink
        >
        <button type="button" @click="top">
          <ArrowUp :size="16" />回到顶部
        </button>
      </footer>
    </div>
  </main>
</template>

<style scoped>
.legal-document-page {
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--panel);
  color: var(--ink);
  touch-action: pan-y;
}
.legal-reading {
  max-width: 780px;
  margin: 0 auto;
  padding: 0 28px max(40px, env(safe-area-inset-bottom));
}
.legal-navigation {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 64px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}
.legal-back {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  min-height: 44px;
  font-size: 14px;
}
.legal-brand {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.3px;
}
.legal-heading {
  padding: 36px 0 26px;
}
.legal-eyebrow,
.legal-version {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.8;
}
.legal-heading h1 {
  margin: 9px 0 12px;
  font-size: 29px;
  letter-spacing: -0.5px;
}
.legal-version {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 16px;
}
.legal-summary {
  margin-top: 24px;
  font-size: 16px;
  line-height: 1.9;
  overflow-wrap: anywhere;
}
.legal-toc {
  margin-bottom: 34px;
  padding: 20px 22px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--soft);
}
.legal-toc h2 {
  margin-bottom: 9px;
  font-size: 16px;
}
.legal-toc ol {
  margin: 0;
  padding-left: 0;
  list-style: none;
}
.legal-toc li {
  margin-top: 4px;
  font-size: 14px;
  line-height: 1.8;
}
.legal-toc a {
  display: inline-block;
  padding: 4px 0;
  text-decoration: underline;
  text-decoration-color: var(--line);
  text-underline-offset: 4px;
}
.legal-section {
  margin-top: 28px;
  scroll-margin-top: 84px;
  font-size: 16px;
  line-height: 1.9;
  overflow-wrap: anywhere;
}
.legal-section h2 {
  margin-bottom: 13px;
  font-size: 19px;
}
.legal-section p + p {
  margin-top: 12px;
}
.legal-section ul {
  margin: 12px 0 0;
  padding-left: 23px;
}
.legal-section li + li {
  margin-top: 8px;
}
.legal-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 36px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
  font-size: 14px;
}
.legal-footer a,
.legal-footer button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
}
.legal-footer button {
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
}
@media (max-width: 600px) {
  .legal-reading {
    padding-inline: 20px;
  }
  .legal-heading {
    padding-top: 26px;
  }
  .legal-heading h1 {
    font-size: 25px;
  }
  .legal-toc {
    padding: 17px 18px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .legal-document-page {
    scroll-behavior: auto;
  }
}
</style>
