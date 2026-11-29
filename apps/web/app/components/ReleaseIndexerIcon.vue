<script setup lang="ts">
import { Icon } from "@iconify/vue/offline";
import { ref, watch } from "vue";
import { icons } from "../lib/icons";

const props = defineProps<{
  url: string | null | undefined;
  fallbackLabel?: string;
}>();

const failed = ref(false);
const loaded = ref(false);

watch(
  () => props.url,
  () => {
    failed.value = false;
    loaded.value = false;
  },
);
</script>

<template>
  <span
    aria-hidden="true"
    class="relative inline-flex items-center justify-center overflow-hidden"
  >
    <template v-if="url && !failed">
      <img
        v-show="!fallbackLabel || loaded"
        :src="url"
        alt=""
        referrerpolicy="no-referrer"
        class="object-contain"
        :class="[
          fallbackLabel ? 'size-3.5' : 'absolute inset-0 size-full',
          { 'opacity-0': !fallbackLabel && !loaded },
        ]"
        @load="loaded = true"
        @error="failed = true"
      />
    </template>
    <span
      v-if="fallbackLabel && !loaded"
      class="block max-w-24 truncate text-xs"
    >
      {{ fallbackLabel }}
    </span>
    <Icon
      v-if="!fallbackLabel && (!loaded || failed)"
      :icon="icons.globe"
      class="size-full text-muted-foreground"
    />
  </span>
</template>
