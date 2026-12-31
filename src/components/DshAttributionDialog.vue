<script setup lang="ts">
import { Capacitor } from "@capacitor/core";
import { ArrowUpRight } from "lucide-vue-next";
import AppDialog from "./AppDialog.vue";

defineEmits<{ close: [] }>();

const references = [
  { name: "DSH Go 原项目", url: "https://github.com/ccch1mneyyy/dsh-go" },
  { name: "原项目作者 ccch1mneyyy", url: "https://github.com/ccch1mneyyy" },
  {
    name: "DeepSeek Harness",
    url: "https://github.com/deepseek-ai/deepseek-harness",
  },
];

function openExternal(url: string) {
  window.open(
    url,
    Capacitor.isNativePlatform() ? "_system" : "_blank",
    "noopener,noreferrer",
  );
}
</script>

<template>
  <AppDialog
    title="主机功能说明与致谢"
    compact
    centered
    @close="$emit('close')"
  >
    <div class="dsh-attribution">
      <p>
        樱绊的主机功能参考了 DSH Go
        的远程连接与会话交互思路，并结合樱绊的使用场景重新设计与实现。
      </p>
      <p>感谢 DSH Go 作者 ccch1mneyyy 及贡献者提供的启发。</p>
      <p>
        主机任务由用户连接的 DeepSeek Harness
        执行。樱绊为单独维护的第三方客户端，非 DSH Go 或 DeepSeek 官方产品。
      </p>
      <nav class="dsh-reference-links" aria-label="主机功能参考项目">
        <a
          v-for="reference in references"
          :key="reference.url"
          :href="reference.url"
          target="_blank"
          rel="noopener noreferrer"
          @click.prevent="openExternal(reference.url)"
        >
          <span>{{ reference.name }}</span>
          <ArrowUpRight :size="16" aria-hidden="true" />
        </a>
      </nav>
      <p class="dsh-attribution-rights">
        参考项目的名称、标识及原项目内容的相关权利归各自权利人所有。
      </p>
    </div>
  </AppDialog>
</template>

<style scoped>
.dsh-attribution {
  display: grid;
  gap: 16px;
  padding-top: 4px;
  color: var(--ink);
  font-size: calc(13px * var(--ui-font-scale, 1));
  line-height: 1.9;
  overflow-wrap: anywhere;
}
.dsh-attribution p {
  margin: 0;
}
.dsh-reference-links {
  display: grid;
  gap: 8px;
}
.dsh-reference-links a {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  color: var(--accent);
  text-decoration: none;
}
.dsh-reference-links a > svg {
  flex-shrink: 0;
}
.dsh-reference-links a:hover {
  background: var(--soft);
}
.dsh-reference-links a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.dsh-attribution-rights {
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
</style>
