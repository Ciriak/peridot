<script setup lang="ts">
import { useI18n, useState } from "#imports";
import type { PlaylistDetailResponse } from "@peridot/contracts";
import { useQueryClient } from "@tanstack/vue-query";
import { type ResolvedQuickPickItem } from "../lib/quick-picks";
import { computed, ref } from "vue";
import { useLibraryPlayer } from "../composables/use-library-player";
import { useOfflineTracks } from "../composables/use-offline-tracks";
import { useQueryScope } from "../composables/use-query-scope";
import { useServer } from "../composables/use-server";
import { useServerConnection } from "../composables/use-server-connection";
import { useSession } from "../composables/use-session";
import { trackCoverUrl } from "../lib/library";
import { loadCollectionTracks } from "../lib/catalog-collections";
import { fetchPlaylist, isPeridotNetworkError } from "../lib/peridot-client";
import { isTrackPlayable } from "../lib/offline-playback";
import {
  isAutomaticPlaylistKind,
  playlistPlayableTracks,
} from "../lib/playlists";
import { queryKeys } from "../lib/query-keys";
import AlbumContextMenu from "./AlbumContextMenu.vue";
import QuickPickTileContent from "./QuickPickTileContent.vue";
import PlaylistContextMenu from "./PlaylistContextMenu.vue";
import TrackContextMenu from "./TrackContextMenu.vue";

const props = defineProps<{ item: ResolvedQuickPickItem }>();
const { t } = useI18n();
const { address } = useServer();
const { scope } = useQueryScope();
const { status: serverStatus } = useServerConnection();
const { token } = useSession();
const queryClient = useQueryClient();
const {
  active,
  playing,
  loading,
  unavailableTrackIdSet,
  play,
  toggleCollectionPlayback,
  togglePlayback,
  isPlaybackTargetActive,
} = useLibraryPlayer();
const { savedTracks, tracksMatching } = useOfflineTracks();
const savedTrackIds = computed(
  () => new Set(savedTracks.value.map((saved) => saved.track.id)),
);
const activePlaylistId = useState<string | null>(
  "player-active-playlist-id",
  () => null,
);
const coverUrl = computed(() =>
  props.item.kind === "playlist"
    ? null
    : trackCoverUrl(
        address.value ?? "",
        props.item.kind === "media"
          ? props.item.media.coverUrl
          : props.item.album.coverUrl,
      ),
);
const playlistCoverUrls = computed(() =>
  props.item.kind === "playlist"
    ? props.item.playlist.coverUrls.flatMap((url) => {
        const resolved = trackCoverUrl(address.value ?? "", url);
        return resolved ? [resolved] : [];
      })
    : [],
);
const title = computed(() =>
  props.item.kind === "media"
    ? props.item.media.title
    : props.item.kind === "album"
      ? props.item.album.title
      : props.item.playlist.name,
);
const albumTarget = computed(() =>
  props.item.kind === "album"
    ? { kind: "album" as const, id: props.item.album.id }
    : null,
);
const playlistTarget = computed(() =>
  props.item.kind === "playlist"
    ? {
        kind: "playlist" as const,
        id: props.item.playlist.id,
        recordActivity: !isAutomaticPlaylistKind(props.item.playlist.kind),
      }
    : null,
);
const activeItem = computed(() => {
  const activeTrackId = active.value?.id;
  if (props.item.kind === "media") {
    return Boolean(activeTrackId && activeTrackId === props.item.media.id);
  }
  if (props.item.kind === "playlist") {
    return activePlaylistId.value === props.item.playlist.id;
  }
  return Boolean(
    (albumTarget.value && isPlaybackTargetActive(albumTarget.value)) ||
    active.value?.albumId === props.item.album.id,
  );
});
const playable = computed(() => {
  const item = props.item;
  if (item.kind === "media") {
    return isTrackPlayable(item.media, {
      serverLost: serverStatus.value === "lost",
      savedTrackIds: savedTrackIds.value,
      unavailableTrackIds: unavailableTrackIdSet.value,
    });
  }
  if (item.kind === "playlist") {
    return Boolean(item.playlist.availableTrackCount) || activeItem.value;
  }
  if (serverStatus.value !== "lost") return Boolean(item.album.trackCount);
  return savedTracks.value.some(
    (saved) => saved.track.albumId === item.album.id,
  );
});
const playlistPlaybackActive = computed(
  () =>
    Boolean(
      playlistTarget.value && isPlaybackTargetActive(playlistTarget.value),
    ) || Boolean(activeItem.value && playing.value),
);
const playlistControlEnabled = computed(
  () => playable.value || (activeItem.value && playing.value),
);
const playLabel = computed(() => {
  if (activeItem.value) {
    if (playing.value) {
      return t("quickPicks.pause", { title: title.value });
    }
    if (props.item.kind === "album") {
      return t("quickPicks.playAlbum", { title: title.value });
    }
    if (props.item.kind === "playlist") {
      return t("playlistCard.play", { playlist: title.value });
    }
    return t("quickPicks.resume", { title: title.value });
  }
  if (props.item.kind === "playlist") {
    return t("playlistCard.play", { playlist: title.value });
  }
  return props.item.kind === "album"
    ? t("quickPicks.playAlbum", { title: title.value })
    : t("quickPicks.playTrack", { title: title.value });
});
const playlistActionError = ref<string | null>(null);

async function albumTracks() {
  if (props.item.kind !== "album") return [];
  const album = props.item.album;
  if (serverStatus.value === "lost" || !address.value || !token.value) {
    return tracksMatching((track) => track.albumId === album.id);
  }
  return loadCollectionTracks(address.value, token.value, {
    albumId: album.id,
  });
}

async function loadPlaylistDetail(): Promise<PlaylistDetailResponse | null> {
  if (props.item.kind !== "playlist" || !scope.value || !token.value) {
    return null;
  }
  const key = queryKeys.playlist(scope.value, props.item.playlist.id);
  const cached = queryClient.getQueryData<PlaylistDetailResponse>(key);
  if (cached) return cached;
  if (serverStatus.value === "lost") return null;
  const playlistId = props.item.playlist.id;
  return queryClient.fetchQuery({
    queryKey: key,
    queryFn: () =>
      fetchPlaylist(scope.value!.serverAddress, token.value!, playlistId),
    meta: { persist: true },
  });
}

async function playlistTracks() {
  if (props.item.kind !== "playlist") return [];
  try {
    const detail = await loadPlaylistDetail();
    if (!detail) return [];
    return playlistPlayableTracks(detail.entries, {
      serverLost: serverStatus.value === "lost",
      savedTrackIds: savedTrackIds.value,
      unavailableTrackIds: unavailableTrackIdSet.value,
    });
  } catch (reason) {
    if (isPeridotNetworkError(reason)) return [];
    throw reason;
  }
}

async function toggleItemPlayback() {
  if (!playable.value) return;
  if (
    activeItem.value &&
    playing.value &&
    !(
      (albumTarget.value && isPlaybackTargetActive(albumTarget.value)) ||
      (playlistTarget.value && isPlaybackTargetActive(playlistTarget.value))
    )
  ) {
    togglePlayback();
    return;
  }
  if (props.item.kind === "media") {
    play(props.item.media);
    return;
  }
  const target = albumTarget.value ?? playlistTarget.value;
  if (!target) return;
  try {
    await toggleCollectionPlayback(
      target,
      props.item.kind === "album" ? albumTracks : playlistTracks,
    );
  } catch {
    // The shared player exposes playback failures.
  }
}
</script>

<template>
  <TrackContextMenu
    v-if="item.kind === 'media'"
    :track="item.media"
    @play="toggleItemPlayback"
  >
    <QuickPickTileContent
      :item="item"
      :cover-url="coverUrl"
      :playlist-cover-urls="playlistCoverUrls"
      :active-item="activeItem"
      :playing="playing"
      :play-label="playLabel"
      :busy="activeItem && loading"
      :playable="playable"
      @play="toggleItemPlayback"
    />
  </TrackContextMenu>
  <AlbumContextMenu v-else-if="item.kind === 'album'" :album="item.album">
    <QuickPickTileContent
      :item="item"
      :cover-url="coverUrl"
      :playlist-cover-urls="playlistCoverUrls"
      :active-item="activeItem"
      :playing="playing"
      :play-label="playLabel"
      :busy="activeItem && loading"
      :playable="playable"
      @play="toggleItemPlayback"
    />
  </AlbumContextMenu>
  <PlaylistContextMenu
    v-else-if="item.kind === 'playlist'"
    :playlist="item.playlist"
    :control-enabled="playlistControlEnabled"
    :playback-active="playlistPlaybackActive"
    @action-error="playlistActionError = $event"
    @play="toggleItemPlayback"
  >
    <QuickPickTileContent
      :item="item"
      :cover-url="coverUrl"
      :playlist-cover-urls="playlistCoverUrls"
      :active-item="activeItem"
      :playing="playing"
      :play-label="playLabel"
      :busy="activeItem && loading"
      :playable="playable"
      @play="toggleItemPlayback"
    />
  </PlaylistContextMenu>
  <p v-if="playlistActionError" role="alert" class="text-xs text-destructive">
    {{ playlistActionError }}
  </p>
</template>
