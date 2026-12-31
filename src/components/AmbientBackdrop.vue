<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

defineProps<{ meteors: boolean }>();

const paused = ref(document.hidden);
const stars = Array.from({ length: 36 }, (_, index) => ({
  bright: index % 7 === 0,
  style: {
    left: `${(index * 29 + 7) % 100}%`,
    top: `${(index * 43 + 11) % 100}%`,
    width: `${index % 7 === 0 ? 3 : 1.5 + (index % 3) * 0.35}px`,
    height: `${index % 7 === 0 ? 3 : 1.5 + (index % 3) * 0.35}px`,
    animationDuration: `${3.8 + (index % 7) * 0.65}s`,
    animationDelay: `${index * -0.81}s`,
    "--star-peak": `${0.45 + (index % 5) * 0.1}`,
  },
}));
const petals = Array.from({ length: 14 }, (_, index) => ({
  style: {
    left: `${(index * 31 + 4) % 100}%`,
    width: `${8 + (index % 4) * 1.5}px`,
    height: `${11 + (index % 4) * 2}px`,
    animationDuration: `${17 + (index % 5) * 2.3}s`,
    animationDelay: `${index * -2.7}s`,
    "--petal-drift": `${index % 2 === 0 ? 1 : -1}`,
    "--petal-turn": `${(index % 3) * 60}deg`,
  },
}));
const moonMotes = Array.from({ length: 12 }, (_, index) => ({
  style: {
    left: `${(index * 37 + 6) % 100}%`,
    top: `${18 + ((index * 23) % 78)}%`,
    width: `${index % 4 === 0 ? 3 : 2}px`,
    height: `${index % 4 === 0 ? 3 : 2}px`,
    animationDuration: `${18 + (index % 5) * 3}s`,
    animationDelay: `${index * -3.4}s`,
    "--mote-shift": `${index % 2 === 0 ? 22 : -18}px`,
  },
}));

function syncVisibility() {
  paused.value = document.hidden;
}

onMounted(() => {
  syncVisibility();
  document.addEventListener("visibilitychange", syncVisibility);
});
onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", syncVisibility);
});
</script>

<template>
  <div
    class="ambient-backdrop"
    :class="{ 'is-paused': paused }"
    aria-hidden="true"
    inert
  >
    <div class="ambient-edges">
      <span class="ambient-glow ambient-glow--violet" />
      <span class="ambient-glow ambient-glow--blue" />
      <span class="ambient-glow ambient-glow--mint" />
    </div>
    <div class="ambient-stars">
      <span
        v-for="(star, index) in stars"
        :key="index"
        class="ambient-star"
        :class="{ 'ambient-star--bright': star.bright }"
        :style="star.style"
      />
    </div>
    <div class="ambient-petals">
      <span
        v-for="(petal, index) in petals"
        :key="index"
        class="ambient-petal"
        :style="petal.style"
      />
    </div>
    <div class="ambient-moonlight">
      <span class="ambient-moon-halo" />
      <span class="ambient-moon" />
      <span class="ambient-moon-haze ambient-moon-haze--high" />
      <span class="ambient-moon-haze ambient-moon-haze--low" />
      <span
        v-for="(mote, index) in moonMotes"
        :key="index"
        class="ambient-moon-mote"
        :style="mote.style"
      />
    </div>
    <div v-if="meteors" class="ambient-trails">
      <span class="ambient-meteor ambient-meteor--right">
        <i class="ambient-particle" /><i class="ambient-particle" /><i
          class="ambient-particle"
        />
      </span>
      <span class="ambient-meteor ambient-meteor--left">
        <i class="ambient-particle" /><i class="ambient-particle" /><i
          class="ambient-particle"
        />
      </span>
      <span class="ambient-meteor ambient-meteor--far">
        <i class="ambient-particle" /><i class="ambient-particle" /><i
          class="ambient-particle"
        />
      </span>
    </div>
  </div>
</template>

<style scoped>
.ambient-backdrop {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: none;
  overflow: hidden;
  contain: strict;
  pointer-events: none;
  user-select: none;
}
:global(:root[data-theme-effect]:not([data-theme-effect="none"]) .ambient-backdrop) {
  display: block;
}
.ambient-edges,
.ambient-trails,
.ambient-stars,
.ambient-petals {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.ambient-moonlight {
  position: absolute;
  inset: 0;
  display: none;
  overflow: hidden;
  pointer-events: none;
}
:global(:root[data-theme-effect="moonlight"] .ambient-moonlight) {
  display: block;
}
.ambient-moon-halo {
  position: absolute;
  top: -140px;
  right: -100px;
  width: clamp(360px, 54vw, 780px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: radial-gradient(
    circle,
    #dbe7ff15 0%,
    #9bafe614 21%,
    #b6a8dc08 42%,
    transparent 68%
  );
  animation: ambient-moon-breathe 20s ease-in-out infinite alternate;
}
.ambient-moon {
  position: absolute;
  top: clamp(86px, 16vh, 150px);
  right: clamp(20px, 7vw, 120px);
  width: clamp(62px, 9vw, 104px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: radial-gradient(circle at 72% 75%, #fbf3dc, #d3e1fa 58%, #a2b4d8);
  mask-image: radial-gradient(circle at 30% 31%, transparent 0 54%, #000 55%);
  opacity: 0.38;
  transform: rotate(-18deg);
}
.ambient-moon::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background:
    radial-gradient(ellipse at 65% 77%, #596d9b22 0 6%, transparent 7%),
    radial-gradient(ellipse at 79% 54%, #69769b26 0 4%, transparent 5%),
    radial-gradient(ellipse at 44% 85%, #69769b22 0 3%, transparent 4%);
}
.ambient-moon-haze {
  position: absolute;
  width: clamp(360px, 75vw, 1000px);
  height: clamp(100px, 22vh, 230px);
  border-radius: 50%;
  background: radial-gradient(
    ellipse,
    #becfee0c,
    #9cafea08 35%,
    transparent 70%
  );
  animation: ambient-moon-sway 32s ease-in-out infinite alternate;
}
.ambient-moon-haze--high {
  top: 9%;
  right: -22%;
  transform: rotate(-18deg);
}
.ambient-moon-haze--low {
  bottom: 2%;
  left: -28%;
  animation-delay: -19s;
  animation-direction: alternate-reverse;
}
.ambient-moon-mote {
  position: absolute;
  border-radius: 50%;
  background: #e6e4cc;
  box-shadow:
    0 0 6px #d1e4ff88,
    0 0 13px #b7cbf12e;
  opacity: 0;
  animation: ambient-moon-float 24s ease-in-out infinite both;
}
.ambient-moon-mote:nth-of-type(3n) {
  background: #c8d6f3;
}
.ambient-trails,
.ambient-stars,
.ambient-petals {
  display: none;
}
:global(:root[data-theme-effect="meteors"] .ambient-trails),
:global(:root[data-theme-effect="stars"] .ambient-stars),
:global(:root[data-theme-effect="petals"] .ambient-petals) {
  display: block;
}
:global(:root[data-theme="dark"] .ambient-edges) {
  opacity: 0.48;
}
:global(:root[data-theme="dark"] .ambient-glow--violet) {
  background: radial-gradient(
    ellipse,
    #b7bfd629,
    #aeb9e610 36%,
    transparent 70%
  );
}
:global(:root[data-theme="dark"] .ambient-glow--blue) {
  background: radial-gradient(
    ellipse,
    #809bc226,
    #96b8da0d 37%,
    transparent 70%
  );
}
:global(:root[data-theme="dark"] .ambient-glow--mint) {
  background: radial-gradient(
    ellipse,
    #b6aed51c,
    #c9bfd20a 35%,
    transparent 70%
  );
}
:global(:root[data-theme="starry"] .ambient-edges) {
  opacity: 0.65;
}
:global(:root[data-theme="sakura"] .ambient-edges) {
  opacity: 0.3;
}
:global(:root[data-theme="sakura"] .ambient-glow--violet) {
  background: radial-gradient(
    ellipse,
    #e6a4b43d,
    #edc3cc17 36%,
    transparent 70%
  );
}
:global(:root[data-theme="sakura"] .ambient-glow--blue),
:global(:root[data-theme="sakura"] .ambient-glow--mint) {
  background: radial-gradient(
    ellipse,
    #efbdd02e,
    #f5d5df14 36%,
    transparent 70%
  );
}
.ambient-backdrop.is-paused * {
  animation-play-state: paused;
}
.ambient-stars,
.ambient-petals {
  /* Let decorations read most clearly in the margins, away from message text. */
  mask-image: linear-gradient(
    to right,
    #000,
    #0009 20%,
    #0005 45%,
    #0005 55%,
    #0009 80%,
    #000
  );
}
.ambient-star {
  position: absolute;
  border-radius: 50%;
  background: #dce7ff;
  box-shadow: 0 0 7px #91b4ff7a;
  opacity: 0.2;
  animation: ambient-twinkle 5s ease-in-out infinite;
}
.ambient-star--bright::before,
.ambient-star--bright::after {
  content: "";
  position: absolute;
  top: 50%;
  left: 50%;
  width: 1px;
  height: 9px;
  border-radius: 50%;
  background: linear-gradient(transparent, #dce7ffb3, transparent);
  transform: translate(-50%, -50%);
}
.ambient-star--bright::after {
  transform: translate(-50%, -50%) rotate(90deg);
}
.ambient-petal {
  position: absolute;
  top: -28px;
  border-radius: 75% 15% 65% 35%;
  background: linear-gradient(135deg, #f8d4e2 5%, #edafc6 55%, #d893b1);
  box-shadow: inset 1px 1px 1px #fff8;
  opacity: 0;
  animation: ambient-petal-fall 20s linear infinite both;
}
.ambient-petal::after {
  content: "";
  position: absolute;
  inset: 20% 48% 8%;
  background: #fff4;
  transform: rotate(25deg);
}
.ambient-edges {
  /* Keep the reading column clear while tinting the opaque page edges. */
  mask-image: linear-gradient(
    to right,
    #000,
    transparent 22%,
    transparent 78%,
    #000
  );
}
.ambient-glow {
  position: absolute;
  width: clamp(280px, 49vw, 760px);
  height: clamp(360px, 65vh, 760px);
  border-radius: 50%;
  opacity: 0.7;
  animation: ambient-drift 24s ease-in-out infinite alternate;
}
.ambient-glow--violet {
  top: -24%;
  right: -18%;
  background: radial-gradient(
    ellipse,
    rgb(150 130 240 / 20%),
    rgb(175 160 248 / 9%) 36%,
    transparent 70%
  );
}
.ambient-glow--blue {
  top: 18%;
  left: -26%;
  background: radial-gradient(
    ellipse,
    rgb(106 159 246 / 18%),
    rgb(150 190 250 / 8%) 37%,
    transparent 70%
  );
  animation-duration: 29s;
  animation-delay: -11s;
  animation-direction: alternate-reverse;
}
.ambient-glow--mint {
  right: -22%;
  bottom: -30%;
  background: radial-gradient(
    ellipse,
    rgb(98 205 207 / 18%),
    rgb(135 220 220 / 8%) 35%,
    transparent 70%
  );
  animation-duration: 31s;
  animation-delay: -19s;
}
.ambient-meteor {
  position: absolute;
  width: clamp(140px, 17vw, 230px);
  height: 2px;
  border-radius: 50%;
  opacity: 0;
  transform-origin: right center;
  animation: ambient-streak 18s linear infinite both;
  background: linear-gradient(
    to right,
    transparent,
    rgb(163 145 232 / 30%) 25%,
    rgb(133 155 233 / 78%) 76%,
    rgb(94 135 226 / 98%)
  );
  box-shadow: 0 0 8px rgb(143 156 234 / 24%);
}
.ambient-meteor::after {
  content: "";
  position: absolute;
  right: -2px;
  top: -1px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: rgb(115 151 234 / 98%);
  box-shadow:
    0 0 5px rgb(143 156 234 / 65%),
    0 0 14px rgb(156 142 235 / 32%);
}
.ambient-meteor--right {
  top: 10%;
  left: 75%;
  --meteor-angle: 148deg;
  --meteor-start-x: 30vw;
  --meteor-start-y: -15vh;
  --meteor-end-x: -95vw;
  --meteor-end-y: 68vh;
  animation-delay: 0.4s;
}
.ambient-meteor--left {
  top: 35%;
  left: 30%;
  --meteor-angle: 27deg;
  --meteor-start-x: -50vw;
  --meteor-start-y: -20vh;
  --meteor-end-x: 85vw;
  --meteor-end-y: 45vh;
  animation-delay: 6.4s;
}
.ambient-meteor--far {
  top: 28%;
  left: 90%;
  --meteor-angle: 148deg;
  --meteor-start-x: 20vw;
  --meteor-start-y: -15vh;
  --meteor-end-x: -110vw;
  --meteor-end-y: 65vh;
  animation-delay: 12.4s;
}
.ambient-particle {
  position: absolute;
  right: 24px;
  top: 7px;
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: rgb(126 151 232 / 80%);
  box-shadow: 0 0 6px rgb(145 155 237 / 48%);
}
.ambient-particle:nth-child(2) {
  right: 62px;
  top: -6px;
  opacity: 0.65;
}
.ambient-particle:nth-child(3) {
  right: 100px;
  top: 10px;
  opacity: 0.4;
}
@keyframes ambient-drift {
  from {
    transform: translate3d(0, -15px, 0) scale(0.95);
    opacity: 0.52;
  }
  to {
    transform: translate3d(18px, 25px, 0) scale(1.06);
    opacity: 0.82;
  }
}
@keyframes ambient-moon-breathe {
  from {
    opacity: 0.55;
    transform: scale(0.96);
  }
  to {
    opacity: 0.95;
    transform: scale(1.04);
  }
}
@keyframes ambient-moon-sway {
  from {
    transform: translate3d(-14px, 0, 0) rotate(-16deg);
    opacity: 0.5;
  }
  to {
    transform: translate3d(22px, -12px, 0) rotate(-12deg);
    opacity: 0.9;
  }
}
@keyframes ambient-moon-float {
  0%,
  100% {
    opacity: 0;
    transform: translate3d(0, 25px, 0);
  }
  25% {
    opacity: 0.55;
  }
  70% {
    opacity: 0.35;
  }
  95% {
    opacity: 0;
    transform: translate3d(var(--mote-shift), -86px, 0);
  }
}
@keyframes ambient-streak {
  0%,
  1% {
    transform: translate3d(var(--meteor-start-x), var(--meteor-start-y), 0)
      rotate(var(--meteor-angle));
    opacity: 0;
  }
  4% {
    opacity: 0.9;
  }
  13% {
    opacity: 0.8;
  }
  18%,
  100% {
    transform: translate3d(var(--meteor-end-x), var(--meteor-end-y), 0)
      rotate(var(--meteor-angle));
    opacity: 0;
  }
}
@keyframes ambient-twinkle {
  0%,
  100% {
    opacity: 0.16;
    transform: scale(0.8);
  }
  48% {
    opacity: var(--star-peak);
    transform: scale(1.12);
  }
}
@keyframes ambient-petal-fall {
  0% {
    opacity: 0;
    transform: translate3d(0, -20px, 0) rotate(var(--petal-turn)) rotateY(0deg);
  }
  10% {
    opacity: 0.6;
  }
  35% {
    transform: translate3d(calc(var(--petal-drift) * 24px), 35vh, 0)
      rotate(calc(var(--petal-turn) + 110deg)) rotateY(75deg);
  }
  65% {
    opacity: 0.5;
    transform: translate3d(calc(var(--petal-drift) * -18px), 65vh, 0)
      rotate(calc(var(--petal-turn) + 220deg)) rotateY(155deg);
  }
  100% {
    opacity: 0;
    transform: translate3d(
        calc(var(--petal-drift) * 36px),
        calc(100vh + 60px),
        0
      )
      rotate(calc(var(--petal-turn) + 320deg)) rotateY(240deg);
  }
}
@media (max-width: 720px) {
  .ambient-star:nth-child(n + 25),
  .ambient-petal:nth-child(n + 9) {
    display: none;
  }
  .ambient-moon-mote:nth-of-type(n + 13) {
    display: none;
  }
  .ambient-moon {
    top: 108px;
    right: 22px;
    opacity: 0.3;
  }
  .ambient-meteor--right,
  .ambient-meteor--far {
    --meteor-angle: 125deg;
  }
  .ambient-meteor--left {
    --meteor-angle: 49deg;
  }
}
@media (prefers-reduced-motion: reduce) {
  .ambient-moon-halo,
  .ambient-moon-haze {
    animation: none;
  }
  .ambient-moon-mote {
    display: none;
    animation: none;
  }
  .ambient-glow {
    animation: none;
    opacity: 0.6;
  }
  .ambient-trails {
    display: none !important;
  }
  .ambient-meteor {
    animation: none;
  }
  .ambient-star {
    animation: none;
    opacity: 0.38;
  }
  .ambient-petals {
    display: none !important;
  }
}
</style>
