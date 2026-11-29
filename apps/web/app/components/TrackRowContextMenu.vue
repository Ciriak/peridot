<script setup lang="ts">
import type { PlaylistEntryResponse } from "@peridot/contracts";
import TrackContextMenu from "./TrackContextMenu.vue";

defineProps<{ entry: PlaylistEntryResponse }>();
const emit = defineEmits<{ play: [] }>();
</script>

<template>
  <TrackContextMenu
    :track="entry.media"
    :fallback-title="entry.title"
    :fallback-artist="entry.artist"
    :fallback-artists="entry.artists"
    @play="emit('play')"
  >
    <slot />
  </TrackContextMenu>
</template>
