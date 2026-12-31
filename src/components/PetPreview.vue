<script setup lang="ts">
withDefaults(defineProps<{ image: string; name?: string; atlas?: boolean }>(), {
  name: "",
  atlas: false,
});
</script>
<template>
  <span class="pet-preview" :class="{ 'is-atlas': atlas }">
    <img
      :src="image"
      :alt="name"
      draggable="false"
      decoding="async"
      loading="lazy"
    />
  </span>
</template>
<style scoped>
.pet-preview {
  position: relative;
  display: block;
  width: 64px;
  height: 64px;
  flex: 0 0 64px;
  overflow: hidden;
}
.pet-preview img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.pet-preview.is-atlas img {
  position: absolute;
  left: -100%;
  top: -100%;
  width: 400%;
  height: 200%;
  max-width: none;
}
</style>
