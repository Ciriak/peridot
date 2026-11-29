<script setup lang="ts">
import { useI18n } from "#imports";
import { Icon } from "@iconify/vue/offline";
import { Button } from "@peridot/ui/components/ui/button";
import { ScrollingText } from "@peridot/ui/components/ui/scrolling-text";
import { computed } from "vue";
import { useCachedArtwork } from "../composables/use-cached-artwork";
import {
  quickPickArtistNames,
  type ResolvedQuickPickItem,
} from "../lib/quick-picks";
import { albumRoute, artistRoute, trackAlbumTitleRoute } from "../lib/library";
import { icons } from "../lib/icons";
import FadeInImage from "./FadeInImage.vue";
import PlaylistCover from "./PlaylistCover.vue";
import TrackArtistLinks from "./TrackArtistLinks.vue";

const props = defineProps<{
  item: ResolvedQuickPickItem;
  coverUrl: string | null;
  playlistCoverUrls: readonly string[];
  activeItem: boolean;
  playing: boolean;
  playLabel: string;
  busy: boolean;
  playable: boolean;
}>();
const emit = defineEmits<{ play: [] }>();
const { t } = useI18n();

const {
  artworkUrl: cachedCoverUrl,
  failed: coverFailed,
  fromCache: coverFromCache,
} = useCachedArtwork(() => props.coverUrl);
const title = computed(() =>
  props.item.kind === "media"
    ? props.item.media.title
    : props.item.kind === "album"
      ? props.item.album.title
      : props.item.playlist.name,
);
const artistNames = computed(() => quickPickArtistNames(props.item));
const typeIcon = computed(() =>
  props.item.kind === "media"
    ? icons.music
    : props.item.kind === "album"
      ? icons.album
      : icons.playlist,
);
const titleRoute = computed(() =>
  props.item.kind === "media"
    ? (trackAlbumTitleRoute(props.item.media) ??
      artistRoute({ name: props.item.media.artist }))
    : props.item.kind === "album"
      ? albumRoute(props.item.album)
      : `/playlists/${props.item.playlist.id}`,
);
const unavailableTitle = computed(() =>
  !props.playable ? t("trackTable.unavailableTitle") : undefined,
);
</script>

<template>
  <article
    class="group/quick-pick flex min-w-0 items-center gap-2 rounded-md p-1 transition-colors hover:bg-accent"
  >
    <Button
      variant="ghost"
      size="icon-sm"
      class="relative size-10 shrink-0 cursor-pointer overflow-hidden rounded-md p-0"
      :aria-label="playLabel"
      :aria-busy="busy"
      :disabled="!playable"
      @click="emit('play')"
    >
      <PlaylistCover
        v-if="item.kind === 'playlist'"
        :cover-urls="playlistCoverUrls"
        :kind="item.playlist.kind"
        compact
      />
      <template v-else>
        <Icon
          :icon="item.kind === 'album' ? icons.album : icons.music"
          aria-hidden="true"
          class="size-5 text-muted-foreground"
        />
        <FadeInImage
          v-if="cachedCoverUrl && !coverFailed"
          :src="cachedCoverUrl"
          :fade-in="!coverFromCache"
          class="absolute inset-0"
          @error="coverFailed = true"
        />
      </template>
      <span
        aria-hidden="true"
        class="absolute inset-0 flex items-center justify-center bg-background/70 opacity-0 transition-opacity group-hover/quick-pick:opacity-100 group-focus-within/quick-pick:opacity-100"
      >
        <Icon
          :icon="activeItem && playing ? icons.pause : icons.play"
          class="size-4 text-foreground"
        />
      </span>
    </Button>
    <div class="min-w-0 flex-1">
      <NuxtLink
        :to="titleRoute"
        class="flex min-w-0 items-center gap-1 rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :title="title"
      >
        <Icon
          :icon="typeIcon"
          aria-hidden="true"
          class="size-3 shrink-0 text-muted-foreground"
        />
        <ScrollingText
          class="min-w-0 flex-1 text-xs font-medium"
          :class="!playable && 'opacity-50'"
          :title="unavailableTitle"
        >
          {{ title }}
        </ScrollingText>
      </NuxtLink>
      <ScrollingText
        v-if="item.kind === 'playlist'"
        class="w-full text-xs text-muted-foreground"
        :title="
          t(
            'count.track',
            { count: item.playlist.trackCount },
            item.playlist.trackCount,
          )
        "
      >
        {{
          t(
            "count.track",
            { count: item.playlist.trackCount },
            item.playlist.trackCount,
          )
        }}
      </ScrollingText>
      <ScrollingText
        v-else
        class="w-full text-xs text-muted-foreground"
        :title="artistNames.join(', ')"
      >
        <TrackArtistLinks :artists="artistNames" />
      </ScrollingText>
    </div>
  </article>
</template>
