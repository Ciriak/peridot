<script setup lang="ts">
import { Skeleton } from "@peridot/ui/components/ui/skeleton";
</script>

<template>
  <div
    aria-hidden="true"
    class="flex min-w-0 items-center gap-2 rounded-lg border bg-card p-3 text-card-foreground"
  >
    <Skeleton class="size-16 shrink-0 rounded-full" />
    <div class="min-w-0 flex-1 space-y-2">
      <Skeleton class="h-4 w-3/4 rounded" />
      <Skeleton class="h-3 w-1/2" />
    </div>
  </div>
</template>
