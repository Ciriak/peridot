<script setup lang="ts">
import { Skeleton } from "@peridot/ui/components/ui/skeleton";
</script>

<template>
  <div
    aria-hidden="true"
    class="min-w-0 rounded-lg border bg-card p-3 text-card-foreground"
  >
    <div class="space-y-3">
      <Skeleton class="aspect-square" />
      <div class="space-y-2">
        <Skeleton class="h-4 w-3/4 rounded" />
        <Skeleton class="h-3 w-1/2" />
      </div>
    </div>
  </div>
</template>
