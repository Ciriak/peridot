<script setup lang="ts">
import { Skeleton } from "@peridot/ui/components/ui/skeleton";
import { computed } from "vue";

const props = withDefaults(
  defineProps<{
    label?: string;
    rows?: number;
    compact?: boolean;
    variant?: "contained" | "cards" | "plain";
    avatar?: "square" | "circle" | "none";
    actions?: boolean;
    subtitle?: boolean;
  }>(),
  {
    rows: 3,
    compact: false,
    variant: "contained",
    avatar: "square",
    actions: true,
    subtitle: true,
  },
);

const wrapperClass = computed(() => {
  if (props.variant === "contained") {
    return "divide-y overflow-hidden rounded-lg border bg-card text-card-foreground";
  }
  if (props.variant === "cards") return "space-y-3";
  return props.compact ? "space-y-2" : "space-y-3";
});

const rowClass = computed(() => {
  if (props.variant === "contained") {
    return props.compact
      ? "flex items-center gap-2 p-2"
      : "flex items-center gap-3 p-4";
  }
  if (props.variant === "cards") {
    return "flex items-center gap-3 rounded-lg border bg-card p-4 text-card-foreground";
  }
  return props.compact
    ? "flex items-center gap-2 p-1"
    : "flex items-center gap-3 p-4";
});

const avatarClass = computed(() => {
  const shape = props.avatar === "circle" ? "rounded-full" : "rounded-md";
  return [props.compact ? "size-8" : "size-10", shape, "shrink-0"];
});
</script>

<template>
  <div :role="label ? 'status' : undefined">
    <span v-if="label" class="sr-only">{{ label }}</span>
    <div aria-hidden="true" :class="wrapperClass">
      <div v-for="index in rows" :key="index" :class="rowClass">
        <Skeleton v-if="avatar !== 'none'" :class="avatarClass" />
        <div class="min-w-0 flex-1 space-y-2">
          <Skeleton
            class="h-4"
            :class="[
              compact ? 'w-2/3' : index % 2 === 0 ? 'w-2/5' : 'w-1/2',
              compact ? 'rounded-sm' : 'rounded',
            ]"
          />
          <Skeleton
            v-if="subtitle"
            class="h-3"
            :class="compact ? 'w-1/2' : 'w-1/4'"
          />
        </div>
        <template v-if="actions && !compact">
          <Skeleton class="size-8 shrink-0 rounded-md" />
          <Skeleton
            v-if="variant === 'contained'"
            class="size-8 shrink-0 rounded-md"
          />
        </template>
      </div>
    </div>
  </div>
</template>
