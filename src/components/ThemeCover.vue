<script setup lang="ts">
import { computed } from "vue";
import BackgroundMedia from "./BackgroundMedia.vue";
import type { CustomTheme } from "../core/themes";

type BuiltinTheme = "light" | "dark" | "starry" | "sakura";
const props = defineProps<{ theme?: CustomTheme; builtin?: BuiltinTheme }>();
const palettes: Record<BuiltinTheme, CustomTheme["colors"]> = {
  light: {
    background: "#edf2f5",
    text: "#465362",
    accent: "#9eabb8",
    panel: "#ffffff",
  },
  dark: {
    background: "#151d2c",
    text: "#edf0f9",
    accent: "#a6b8d8",
    panel: "#2a3850",
  },
  starry: {
    background: "#10162e",
    text: "#e6eafa",
    accent: "#a4b8ff",
    panel: "#27335b",
  },
  sakura: {
    background: "#f8e9ef",
    text: "#714a5c",
    accent: "#c98da7",
    panel: "#fff9fb",
  },
};
const effects = {
  light: "meteors",
  dark: "moonlight",
  starry: "stars",
  sakura: "petals",
};
const effect = computed(
  () => props.theme?.effect ?? effects[props.builtin ?? "light"],
);
const variables = computed(() => {
  const colors = props.theme?.colors ?? palettes[props.builtin ?? "light"];
  return {
    "--cover-bg": colors.background,
    "--cover-ink": colors.text,
    "--cover-accent": colors.accent,
    "--cover-panel": colors.panel ?? colors.background,
    "--cover-assistant":
      colors.assistantBubble ?? colors.panel ?? colors.background,
    "--cover-user": colors.userBubble ?? colors.accent,
  };
});
</script>

<template>
  <span
    class="theme-cover"
    :data-effect="effect"
    :style="variables"
    aria-hidden="true"
  >
    <BackgroundMedia
      v-if="theme?.background"
      :src="theme.background"
      class="theme-cover-media"
      paused
    />
    <template v-else>
      <span class="theme-cover-atmosphere"><i></i><i></i><i></i></span>
      <span class="theme-cover-chat"><i></i><i></i></span>
    </template>
  </span>
</template>

<style scoped>
.theme-cover {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  isolation: isolate;
  border: 1px solid color-mix(in srgb, var(--cover-ink) 8%, transparent);
  border-radius: 8px;
  background: var(--cover-bg);
  color: var(--cover-ink);
}
.theme-cover-media {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.theme-cover-atmosphere {
  position: absolute;
  inset: 0;
  background: radial-gradient(
    ellipse at 75% 0,
    color-mix(in srgb, var(--cover-accent) 32%, transparent),
    transparent 75%
  );
}
.theme-cover-atmosphere i {
  position: absolute;
  display: block;
  background: var(--cover-accent);
}
[data-effect="meteors"] .theme-cover-atmosphere i {
  top: 14%;
  left: 20%;
  width: 44%;
  height: 2px;
  transform: rotate(-38deg);
  background: linear-gradient(90deg, transparent, var(--cover-accent));
}
[data-effect="meteors"] .theme-cover-atmosphere i:nth-child(2) {
  top: 36%;
  left: 58%;
  width: 30%;
}
[data-effect="meteors"] .theme-cover-atmosphere i:nth-child(3) {
  top: 16%;
  left: -12%;
  width: 30%;
}
[data-effect="moonlight"] .theme-cover-atmosphere i:first-child {
  top: 12%;
  right: 16%;
  width: 28%;
  aspect-ratio: 1;
  border-radius: 50%;
  box-shadow: -7px 3px 0 1px var(--cover-accent);
  background: transparent;
  transform: rotate(-18deg);
}
[data-effect="stars"] .theme-cover-atmosphere {
  background-image:
    radial-gradient(
      circle at 15% 20%,
      var(--cover-accent) 1px,
      transparent 1.5px
    ),
    radial-gradient(
      circle at 64% 12%,
      var(--cover-accent) 1px,
      transparent 1.5px
    ),
    radial-gradient(
      circle at 82% 38%,
      var(--cover-accent) 1.4px,
      transparent 2px
    ),
    radial-gradient(
      circle at 40% 38%,
      var(--cover-accent) 1px,
      transparent 1.5px
    ),
    radial-gradient(
      ellipse at 85% 0,
      color-mix(in srgb, var(--cover-accent) 32%, transparent),
      transparent 75%
    );
}
[data-effect="petals"] .theme-cover-atmosphere i {
  top: 14%;
  right: 23%;
  width: 12%;
  aspect-ratio: 0.7;
  border-radius: 80% 0 80% 20%;
  opacity: 0.7;
  transform: rotate(24deg);
}
[data-effect="petals"] .theme-cover-atmosphere i:nth-child(2) {
  top: 31%;
  right: 9%;
  width: 9%;
  transform: rotate(75deg);
}
[data-effect="petals"] .theme-cover-atmosphere i:nth-child(3) {
  top: 9%;
  right: 62%;
  width: 7%;
  transform: rotate(-40deg);
}
.theme-cover-chat {
  position: absolute;
  inset: 45% 13% 16%;
  display: grid;
  align-content: space-between;
  gap: 8px;
}
.theme-cover-chat i {
  display: block;
  width: 68%;
  height: 13px;
  border-radius: 6px 6px 6px 2px;
  background: var(--cover-assistant);
  box-shadow: 0 1px 3px #00000008;
}
.theme-cover-chat i:last-child {
  justify-self: end;
  width: 53%;
  border-radius: 6px 6px 2px 6px;
  background: color-mix(in srgb, var(--cover-user) 50%, var(--cover-panel));
}
</style>
