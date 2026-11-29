<script setup lang="ts">
import { Skeleton } from "@peridot/ui/components/ui/skeleton";
import ListSkeleton from "./ListSkeleton.vue";

withDefaults(
  defineProps<{
    label: string;
    profile?: "square" | "circle";
    tracks?: number;
  }>(),
  {
    profile: "square",
    tracks: 6,
  },
);
</script>

<template>
  <div role="status" class="space-y-6">
    <span class="sr-only">{{ label }}</span>
    <div aria-hidden="true" class="space-y-6">
      <section
        class="flex flex-col gap-6 rounded-lg border bg-card p-6 text-card-foreground sm:flex-row sm:items-end"
      >
        <Skeleton
          class="size-40 shrink-0"
          :class="profile === 'circle' ? 'rounded-full' : 'rounded-lg'"
        />
        <div class="min-w-0 flex-1 space-y-3">
          <Skeleton class="h-3 w-24" />
          <Skeleton class="h-8 w-2/3" />
          <Skeleton class="h-4 w-1/3" />
          <div class="flex flex-wrap items-center gap-3 pt-1">
            <Skeleton class="size-10 rounded-full" />
            <Skeleton class="size-10 rounded-full" />
            <Skeleton class="h-6 w-20 rounded-full" />
            <Skeleton class="h-4 w-24" />
          </div>
        </div>
      </section>
      <section class="space-y-4">
        <Skeleton class="h-6 w-32" />
        <ListSkeleton :rows="tracks" :actions="false" />
      </section>
    </div>
  </div>
</template>
