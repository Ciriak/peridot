<script setup lang="ts">
import { computed } from "vue";
import AlbumCardPlaceholder from "./AlbumCardPlaceholder.vue";
import ArtistCardPlaceholder from "./ArtistCardPlaceholder.vue";

const props = withDefaults(
  defineProps<{
    label: string;
    variant?: "cards" | "artists";
    count?: number;
  }>(),
  {
    variant: "cards",
    count: 10,
  },
);

const gridClass = computed(() =>
  props.variant === "artists"
    ? "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
    : "grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-5",
);
</script>

<template>
  <div role="status">
    <span class="sr-only">{{ label }}</span>
    <div aria-hidden="true" :class="gridClass">
      <template v-if="variant === 'artists'">
        <ArtistCardPlaceholder v-for="index in count" :key="index" />
      </template>
      <template v-else>
        <AlbumCardPlaceholder v-for="index in count" :key="index" />
      </template>
    </div>
  </div>
</template>
