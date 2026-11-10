<script setup lang="ts">
defineProps<{ meteors: boolean }>();
</script>

<template>
  <div class="ambient-backdrop" aria-hidden="true" inert>
    <div class="ambient-edges">
      <span class="ambient-glow ambient-glow--violet" />
      <span class="ambient-glow ambient-glow--blue" />
      <span class="ambient-glow ambient-glow--mint" />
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
:global(:root[data-theme="light"] .ambient-backdrop) {
  display: block;
}
.ambient-edges,
.ambient-trails {
  position: absolute;
  inset: 0;
  pointer-events: none;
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
@media (max-width: 720px) {
  .ambient-meteor--right,
  .ambient-meteor--far {
    --meteor-angle: 125deg;
  }
  .ambient-meteor--left {
    --meteor-angle: 49deg;
  }
}
@media (prefers-reduced-motion: reduce) {
  .ambient-glow {
    animation: none;
    opacity: 0.6;
  }
  .ambient-trails {
    display: none;
  }
  .ambient-meteor {
    animation: none;
  }
}
</style>
