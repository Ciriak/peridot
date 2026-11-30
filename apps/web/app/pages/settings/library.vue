<script setup lang="ts">
import { definePageMeta, useI18n } from "#imports";
import { Icon } from "@iconify/vue/offline";
import { Badge } from "@peridot/ui/components/ui/badge";
import { Button } from "@peridot/ui/components/ui/button";
import { PeridotSpinner } from "@peridot/ui/components/ui/spinner";
import { Switch } from "@peridot/ui/components/ui/switch";
import {
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogRoot,
  AlertDialogTitle,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  TooltipContent,
  TooltipPortal,
  TooltipProvider,
  TooltipRoot,
  TooltipTrigger,
} from "reka-ui";
import type { SpotifyPlaylistImportPlaylistResponse } from "@peridot/contracts";
import { computed, onMounted, ref } from "vue";
import { useLibrarySettings } from "../../composables/use-library-settings";
import ListSkeleton from "../../components/ListSkeleton.vue";
import { useOfflineCatalog } from "../../composables/use-offline-catalog";
import { usePullToRefresh } from "../../composables/use-pull-to-refresh";
import { useServerConnection } from "../../composables/use-server-connection";
import { useSpotifyPlaylistImport } from "../../composables/use-spotify-playlist-import";
import { icons } from "../../lib/icons";
import { OFFLINE_CATALOG_MAX_TRACKS } from "../../lib/offline-catalog";

definePageMeta({ layout: "settings" });
const { t, d, n } = useI18n();
const {
  likedTitlesOffline,
  setLikedTitlesOffline,
  verification,
  verificationError,
  saving,
  verified,
  verify,
} = useLibrarySettings();
const { syncStatus } = useOfflineCatalog();
const { status: serverStatus } = useServerConnection();
const {
  source: spotifySource,
  loading: spotifyLoading,
  error: spotifyLoadError,
  load: loadSpotifySource,
  importFile,
  toggle: toggleSpotifyPlaylist,
  syncWithLikes: setSpotifyLikeSync,
  removePlaylist: removeSpotifyPlaylist,
  remove: removeSpotifySource,
  messageFor: spotifyMessage,
} = useSpotifyPlaylistImport();
const MAX_SPOTIFY_UPLOAD_BYTES = 10 * 1024 * 1024;
const selectedSpotifyFile = ref<File | null>(null);
const spotifyFileInput = ref<HTMLInputElement | null>(null);
const spotifyImporting = ref(false);
const spotifyNotice = ref("");
const spotifyWarning = ref("");
const spotifyActionError = ref("");
const togglingSpotifyPlaylists = ref(new Set<string>());
const syncingSpotifyPlaylists = ref(new Set<string>());
const spotifyRemoveOpen = ref(false);
const spotifyRemoving = ref(false);
const spotifyDeleteOpen = ref(false);
const spotifyDeleteTarget = ref<SpotifyPlaylistImportPlaylistResponse | null>(
  null,
);
const spotifyDeleting = ref(false);
const likedTitlesOfflineModel = computed({
  get: () => likedTitlesOffline.value,
  set: (value: boolean) => void setLikedTitlesOffline(value),
});
const switchDisabled = computed(
  () =>
    !verified.value ||
    saving.value ||
    verification.value === "verifying" ||
    serverStatus.value === "lost",
);
const serverLost = computed(() => serverStatus.value === "lost");

async function selectSpotifyFile(event: Event) {
  spotifyActionError.value = "";
  spotifyNotice.value = "";
  spotifyWarning.value = "";
  const file = (event.target as HTMLInputElement).files?.[0] ?? null;
  if (!file) {
    resetSpotifyFileInput();
    return;
  }
  if (!/\.(?:csv|zip)$/iu.test(file.name)) {
    resetSpotifyFileInput();
    spotifyActionError.value = t("settings.library.spotify.invalidType");
    return;
  }
  if (file.size > MAX_SPOTIFY_UPLOAD_BYTES) {
    resetSpotifyFileInput();
    spotifyActionError.value = t("settings.library.spotify.tooLarge");
    return;
  }
  selectedSpotifyFile.value = file;
  await importSpotify();
}

function resetSpotifyFileInput() {
  selectedSpotifyFile.value = null;
  if (spotifyFileInput.value) spotifyFileInput.value.value = "";
}

function chooseSpotifyFile() {
  if (spotifyImporting.value || serverLost.value) return;
  spotifyActionError.value = "";
  spotifyNotice.value = "";
  spotifyWarning.value = "";
  spotifyFileInput.value?.click();
}

async function importSpotify() {
  const file = selectedSpotifyFile.value;
  if (!file || spotifyImporting.value || serverLost.value) {
    resetSpotifyFileInput();
    return;
  }
  spotifyImporting.value = true;
  spotifyActionError.value = "";
  spotifyNotice.value = "";
  spotifyWarning.value = "";
  try {
    const result = await importFile(file);
    spotifyNotice.value = t("settings.library.spotify.imported", {
      added: result.addedPlaylistCount,
      updated: result.updatedPlaylistCount,
    });
    if (result.skippedTrackCount) {
      spotifyWarning.value = t("settings.library.spotify.skipped", {
        count: result.skippedTrackCount,
      });
    }
  } catch (reason) {
    spotifyActionError.value = spotifyMessage(reason);
  } finally {
    spotifyImporting.value = false;
    resetSpotifyFileInput();
  }
}

async function changeSpotifyVisibility(playlistId: string, enabled: boolean) {
  if (serverLost.value || togglingSpotifyPlaylists.value.has(playlistId)) {
    return;
  }
  const next = new Set(togglingSpotifyPlaylists.value);
  next.add(playlistId);
  togglingSpotifyPlaylists.value = next;
  spotifyActionError.value = "";
  try {
    await toggleSpotifyPlaylist(playlistId, enabled);
  } catch (reason) {
    spotifyActionError.value = spotifyMessage(reason);
  } finally {
    const current = new Set(togglingSpotifyPlaylists.value);
    current.delete(playlistId);
    togglingSpotifyPlaylists.value = current;
  }
}

function spotifyPlaylistBusy(playlistId: string) {
  return (
    togglingSpotifyPlaylists.value.has(playlistId) ||
    syncingSpotifyPlaylists.value.has(playlistId) ||
    (spotifyDeleting.value &&
      spotifyDeleteTarget.value?.playlistId === playlistId)
  );
}

function spotifyPlaylistStatus(playlistId: string) {
  if (togglingSpotifyPlaylists.value.has(playlistId)) {
    return t("settings.library.spotify.savingVisibility");
  }
  if (syncingSpotifyPlaylists.value.has(playlistId)) {
    return t("settings.library.spotify.syncingLikes");
  }
  if (
    spotifyDeleting.value &&
    spotifyDeleteTarget.value?.playlistId === playlistId
  ) {
    return t("settings.library.spotify.deleting");
  }
  return null;
}

async function changeSpotifyLikeSync(
  playlist: SpotifyPlaylistImportPlaylistResponse,
  syncWithLikes: boolean,
) {
  if (serverLost.value || spotifyPlaylistBusy(playlist.playlistId)) return;
  const next = new Set(syncingSpotifyPlaylists.value);
  next.add(playlist.playlistId);
  syncingSpotifyPlaylists.value = next;
  spotifyActionError.value = "";
  try {
    await setSpotifyLikeSync(playlist.playlistId, syncWithLikes);
    spotifyNotice.value = t(
      syncWithLikes
        ? "settings.library.spotify.likeSyncEnabled"
        : "settings.library.spotify.likeSyncDisabled",
      { playlist: playlist.title },
    );
  } catch (reason) {
    spotifyActionError.value = spotifyMessage(reason);
  } finally {
    const current = new Set(syncingSpotifyPlaylists.value);
    current.delete(playlist.playlistId);
    syncingSpotifyPlaylists.value = current;
  }
}

function askDeleteSpotifyPlaylist(
  playlist: SpotifyPlaylistImportPlaylistResponse,
) {
  spotifyDeleteTarget.value = playlist;
  spotifyDeleteOpen.value = true;
}

async function deleteSpotifyPlaylist() {
  const playlist = spotifyDeleteTarget.value;
  if (!playlist || spotifyDeleting.value || serverLost.value) return;
  spotifyDeleting.value = true;
  spotifyActionError.value = "";
  try {
    await removeSpotifyPlaylist(playlist.playlistId);
    spotifyDeleteOpen.value = false;
    spotifyDeleteTarget.value = null;
    spotifyNotice.value = t("settings.library.spotify.deleted", {
      playlist: playlist.title,
    });
    spotifyWarning.value = "";
  } catch (reason) {
    spotifyActionError.value = spotifyMessage(reason);
  } finally {
    spotifyDeleting.value = false;
  }
}

async function removeSpotifyImport() {
  if (spotifyRemoving.value || serverLost.value) return;
  spotifyRemoving.value = true;
  spotifyActionError.value = "";
  try {
    await removeSpotifySource();
    spotifyRemoveOpen.value = false;
    spotifyNotice.value = t("settings.library.spotify.removed");
    spotifyWarning.value = "";
    resetSpotifyFileInput();
  } catch (reason) {
    spotifyActionError.value = spotifyMessage(reason);
  } finally {
    spotifyRemoving.value = false;
  }
}

usePullToRefresh(async () => {
  await Promise.all([verify(true), loadSpotifySource(true)]);
});

onMounted(() => void loadSpotifySource());
</script>

<template>
  <div class="space-y-6">
    <h2 class="text-2xl font-semibold tracking-tight">
      {{ t("settings.library") }}
    </h2>
    <section
      aria-labelledby="liked-titles-offline-label"
      class="rounded-lg border bg-card p-4 text-card-foreground"
    >
      <div class="flex items-start gap-3">
        <div
          class="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
        >
          <Icon :icon="icons.cloudDownload" aria-hidden="true" class="size-5" />
        </div>
        <div class="min-w-0 flex-1 space-y-1">
          <p id="liked-titles-offline-label" class="text-sm font-medium">
            {{ t("settings.library.likedTitlesOffline") }}
          </p>
          <p class="text-sm text-muted-foreground">
            {{ t("settings.library.likedTitlesOfflineHelp") }}
          </p>
        </div>
        <Switch
          id="liked-titles-offline"
          v-model="likedTitlesOfflineModel"
          :aria-labelledby="'liked-titles-offline-label'"
          :disabled="switchDisabled"
        />
      </div>
      <p
        v-if="verification === 'verifying' || saving"
        class="mt-3 text-sm text-muted-foreground"
        role="status"
      >
        {{ t("settings.library.preferenceSaving") }}
      </p>
      <p
        v-else-if="verificationError"
        class="mt-3 text-sm text-destructive"
        role="alert"
      >
        {{ verificationError }}
      </p>
      <p
        v-else-if="!verified && serverStatus === 'lost'"
        class="mt-3 text-sm text-muted-foreground"
      >
        {{ t("settings.library.preferenceOffline") }}
      </p>
    </section>
    <p
      v-if="syncStatus === 'too-large'"
      role="status"
      class="rounded-lg border bg-card p-4 text-sm text-muted-foreground"
    >
      {{
        t("settings.library.largeCatalogOfflineUnavailable", {
          limit: n(OFFLINE_CATALOG_MAX_TRACKS, "integer"),
        })
      }}
    </p>
    <section
      aria-labelledby="spotify-playlists-label"
      class="rounded-lg border bg-card p-4 text-card-foreground"
    >
      <div class="flex flex-wrap items-start gap-3">
        <div
          class="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
        >
          <Icon :icon="icons.spotify" aria-hidden="true" class="size-5" />
        </div>
        <div class="min-w-0 flex-1 space-y-1">
          <h3 id="spotify-playlists-label" class="text-sm font-medium">
            {{ t("settings.library.spotify.title") }}
          </h3>
          <p class="text-sm text-muted-foreground">
            {{ t("settings.library.spotify.description") }}
          </p>
          <p class="text-sm text-muted-foreground">
            {{ t("settings.library.spotify.exportHelp") }}
            <a
              href="https://exportify.app/"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4"
            >
              {{ t("settings.library.spotify.exportLink") }}
              <Icon
                :icon="icons.externalLink"
                aria-hidden="true"
                class="size-3"
              />
            </a>
          </p>
        </div>
        <Button
          type="button"
          class="ml-auto shrink-0"
          :disabled="spotifyImporting || serverLost"
          @click="chooseSpotifyFile"
        >
          <PeridotSpinner
            v-if="spotifyImporting"
            :label="t('settings.library.spotify.importing')"
            class="size-4"
          />
          <Icon
            v-else
            :icon="icons.download"
            aria-hidden="true"
            class="size-4"
          />
          {{
            spotifyImporting
              ? t("settings.library.spotify.importing")
              : spotifySource.importedAt
                ? t("settings.library.spotify.update")
                : t("settings.library.spotify.import")
          }}
        </Button>
        <input
          ref="spotifyFileInput"
          type="file"
          accept=".csv,.zip,text/csv,application/zip"
          class="sr-only"
          tabindex="-1"
          aria-hidden="true"
          :disabled="spotifyImporting || serverLost"
          @change="selectSpotifyFile"
        />
      </div>

      <div
        v-if="
          spotifyNotice ||
          spotifyWarning ||
          spotifyActionError ||
          spotifyLoadError
        "
        class="mt-4 space-y-3 border-t pt-4"
      >
        <p
          v-if="spotifyNotice"
          role="status"
          class="text-sm text-muted-foreground"
        >
          {{ spotifyNotice }}
        </p>
        <p v-if="spotifyWarning" role="status" class="text-sm text-warning">
          {{ spotifyWarning }}
        </p>
        <p
          v-if="spotifyActionError || spotifyLoadError"
          role="alert"
          class="text-sm text-destructive"
        >
          {{ spotifyActionError || spotifyLoadError }}
        </p>
      </div>

      <div v-if="spotifyLoading" class="mt-4 border-t pt-4">
        <ListSkeleton
          :label="t('settings.library.spotify.loading')"
          :rows="3"
          compact
          variant="plain"
          :actions="false"
        />
      </div>
      <div
        v-else-if="spotifySource.playlists.length"
        class="mt-4 border-t pt-4"
      >
        <div class="mb-3 space-y-1">
          <h4 class="text-sm font-medium">
            {{ t("settings.library.spotify.playlists") }}
          </h4>
          <p
            v-if="spotifySource.importedAt"
            class="text-xs text-muted-foreground"
          >
            {{
              t("settings.library.spotify.lastImport", {
                date: d(new Date(spotifySource.importedAt), "medium"),
              })
            }}
          </p>
        </div>
        <ul class="divide-y">
          <li
            v-for="playlist in spotifySource.playlists"
            :key="playlist.playlistId"
            class="flex items-center gap-4 py-3"
          >
            <div class="min-w-0 flex-1">
              <div class="flex min-w-0 items-center gap-1.5">
                <NuxtLink
                  v-if="playlist.enabled"
                  :to="`/playlists/${playlist.playlistId}`"
                  class="block min-w-0 truncate text-sm font-medium underline-offset-4 hover:underline"
                >
                  {{ playlist.title }}
                </NuxtLink>
                <p v-else class="min-w-0 truncate text-sm font-medium">
                  {{ playlist.title }}
                </p>
                <TooltipProvider
                  v-if="playlist.syncWithLikes"
                  :delay-duration="150"
                >
                  <TooltipRoot>
                    <TooltipTrigger as-child>
                      <span
                        tabindex="0"
                        class="shrink-0 rounded-full text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        :aria-label="
                          t('settings.library.spotify.syncedWithLikes')
                        "
                      >
                        <Icon
                          :icon="icons.heartFilled"
                          aria-hidden="true"
                          class="size-3.5"
                        />
                      </span>
                    </TooltipTrigger>
                    <TooltipPortal>
                      <TooltipContent
                        side="top"
                        :side-offset="6"
                        class="z-50 max-w-64 rounded-md border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md"
                      >
                        {{ t("settings.library.spotify.syncedWithLikes") }}
                      </TooltipContent>
                    </TooltipPortal>
                  </TooltipRoot>
                </TooltipProvider>
              </div>
              <div class="mt-1 flex flex-wrap items-center gap-2">
                <Badge variant="secondary">
                  {{
                    t("settings.library.spotify.trackCount", {
                      matched: playlist.matchedTrackCount,
                      total: playlist.trackCount,
                    })
                  }}
                </Badge>
                <span
                  v-if="spotifyPlaylistStatus(playlist.playlistId)"
                  class="text-xs text-muted-foreground"
                >
                  {{ spotifyPlaylistStatus(playlist.playlistId) }}
                </span>
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <Switch
                :model-value="playlist.enabled"
                :disabled="
                  spotifyPlaylistBusy(playlist.playlistId) ||
                  spotifyImporting ||
                  serverLost
                "
                :aria-label="
                  t('settings.library.spotify.visibility', {
                    playlist: playlist.title,
                  })
                "
                @update:model-value="
                  (enabled) =>
                    changeSpotifyVisibility(playlist.playlistId, enabled)
                "
              />
              <DropdownMenuRoot>
                <DropdownMenuTrigger as-child>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    :disabled="
                      spotifyPlaylistBusy(playlist.playlistId) ||
                      spotifyImporting ||
                      serverLost
                    "
                    :aria-label="
                      t('settings.library.spotify.actions', {
                        playlist: playlist.title,
                      })
                    "
                  >
                    <Icon :icon="icons.more" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuContent
                    side="bottom"
                    align="end"
                    :side-offset="4"
                    class="z-50 w-64 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
                  >
                    <DropdownMenuCheckboxItem
                      :model-value="playlist.syncWithLikes"
                      :disabled="
                        spotifyPlaylistBusy(playlist.playlistId) ||
                        spotifyImporting
                      "
                      class="flex cursor-pointer items-start gap-2 rounded-sm px-2 py-2 text-sm outline-none data-disabled:cursor-default data-disabled:opacity-50"
                      @update:model-value="
                        (syncWithLikes) =>
                          changeSpotifyLikeSync(playlist, syncWithLikes)
                      "
                    >
                      <Icon
                        :icon="
                          playlist.syncWithLikes ? icons.check : icons.heart
                        "
                        aria-hidden="true"
                        class="mt-0.5 size-4 shrink-0"
                      />
                      <span class="space-y-0.5">
                        <span class="block">
                          {{ t("settings.library.spotify.syncWithLikes") }}
                        </span>
                        <span class="block text-xs text-muted-foreground">
                          {{
                            t(
                              "settings.library.spotify.syncWithLikesDescription",
                            )
                          }}
                        </span>
                      </span>
                    </DropdownMenuCheckboxItem>
                    <DropdownMenuSeparator class="-mx-1 my-1 h-px bg-border" />
                    <DropdownMenuItem
                      :disabled="spotifyPlaylistBusy(playlist.playlistId)"
                      class="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-2 text-sm text-destructive outline-none data-disabled:cursor-default data-disabled:opacity-50"
                      @select="askDeleteSpotifyPlaylist(playlist)"
                    >
                      <Icon
                        :icon="icons.trash"
                        aria-hidden="true"
                        class="size-4"
                      />
                      {{ t("settings.library.spotify.delete") }}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenuPortal>
              </DropdownMenuRoot>
            </div>
          </li>
        </ul>
        <div class="mt-3 flex justify-end border-t pt-3">
          <Button
            type="button"
            variant="destructive"
            size="sm"
            :disabled="spotifyRemoving || serverLost"
            @click="spotifyRemoveOpen = true"
          >
            <Icon :icon="icons.trash" aria-hidden="true" class="size-4" />
            {{ t("settings.library.spotify.remove") }}
          </Button>
        </div>
      </div>
      <p
        v-else-if="!spotifyLoadError"
        class="mt-4 border-t pt-4 text-sm text-muted-foreground"
      >
        {{ t("settings.library.spotify.empty") }}
      </p>
    </section>
  </div>

  <AlertDialogRoot v-model:open="spotifyRemoveOpen">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-50 bg-background/80" />
      <AlertDialogContent
        class="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-card p-6 text-card-foreground shadow-lg"
      >
        <AlertDialogTitle class="text-lg font-semibold">
          {{ t("settings.library.spotify.removeTitle") }}
        </AlertDialogTitle>
        <AlertDialogDescription class="mt-2 text-sm text-muted-foreground">
          {{ t("settings.library.spotify.removeDescription") }}
        </AlertDialogDescription>
        <div class="mt-6 flex justify-end gap-3">
          <AlertDialogCancel as-child>
            <Button type="button" variant="outline">
              {{ t("common.cancel") }}
            </Button>
          </AlertDialogCancel>
          <AlertDialogAction as-child @click="removeSpotifyImport">
            <Button
              type="button"
              variant="destructive"
              :disabled="spotifyRemoving || serverLost"
            >
              {{
                spotifyRemoving
                  ? t("settings.library.spotify.removing")
                  : t("common.remove")
              }}
            </Button>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>

  <AlertDialogRoot v-model:open="spotifyDeleteOpen">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-50 bg-background/80" />
      <AlertDialogContent
        class="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-card p-6 text-card-foreground shadow-lg"
      >
        <AlertDialogTitle class="text-lg font-semibold">
          {{
            t("settings.library.spotify.deleteTitle", {
              playlist: spotifyDeleteTarget?.title,
            })
          }}
        </AlertDialogTitle>
        <AlertDialogDescription class="mt-2 text-sm text-muted-foreground">
          {{ t("settings.library.spotify.deleteDescription") }}
        </AlertDialogDescription>
        <div class="mt-6 flex justify-end gap-3">
          <AlertDialogCancel as-child>
            <Button type="button" variant="outline">
              {{ t("common.cancel") }}
            </Button>
          </AlertDialogCancel>
          <AlertDialogAction as-child @click="deleteSpotifyPlaylist">
            <Button
              type="button"
              variant="destructive"
              :disabled="spotifyDeleting || serverLost"
            >
              {{
                spotifyDeleting
                  ? t("settings.library.spotify.deleting")
                  : t("settings.library.spotify.delete")
              }}
            </Button>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
