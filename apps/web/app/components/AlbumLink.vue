<script setup lang="ts">
import type { AlbumSummaryResponse } from "@peridot/contracts";
import { computed } from "vue";
import { albumRoute, placeholderAlbumRoute } from "../lib/library";
import AlbumContextMenu from "./AlbumContextMenu.vue";

const props = defineProps<{
  album: AlbumSummaryResponse;
  class?: string;
  placeholder?: boolean;
}>();

const albumLinkRoute = computed(() =>
  props.placeholder
    ? placeholderAlbumRoute(props.album)
    : albumRoute(props.album),
);
</script>

<template>
  <AlbumContextMenu :album="album" :placeholder="placeholder">
    <NuxtLink
      :to="albumLinkRoute"
      class="rounded-sm hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      :class="props.class"
      @contextmenu.stop
      @dblclick.stop
    >
      <slot>{{ album.title }}</slot>
    </NuxtLink>
  </AlbumContextMenu>
</template>
