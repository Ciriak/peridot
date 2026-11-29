import { useI18n } from "#imports";
import type {
  SpotifyPlaylistImportResponse,
  SpotifyPlaylistImportResultResponse,
} from "@peridot/contracts";
import { useQuery, useQueryClient } from "@tanstack/vue-query";
import { computed } from "vue";
import {
  deleteSpotifyPlaylist,
  deleteSpotifyPlaylistImport,
  fetchSpotifyPlaylistImport,
  importSpotifyPlaylists,
  updateSpotifyPlaylistLikeSync,
  updateSpotifyPlaylistVisibility,
} from "../lib/peridot-client";
import { queryKeys } from "../lib/query-keys";
import {
  blockingQueryLoading,
  visibleQueryError,
} from "../lib/query-view-state";
import { useLocalizedMessage } from "./use-localized-message";
import { useQueryScope } from "./use-query-scope";
import { useSession } from "./use-session";

const EMPTY_IMPORT: SpotifyPlaylistImportResponse = {
  importedAt: null,
  playlists: [],
};

export function useSpotifyPlaylistImport() {
  const { t } = useI18n();
  const { scope } = useQueryScope();
  const { token } = useSession();
  const { errorMessage } = useLocalizedMessage();
  const queryClient = useQueryClient();
  const queryKey = computed(() =>
    scope.value
      ? queryKeys.spotifyPlaylistImport(scope.value)
      : (["peridot", "unscoped", "playlist-imports", "spotify"] as const),
  );
  const query = useQuery<SpotifyPlaylistImportResponse, Error>({
    queryKey,
    queryFn: () => {
      if (!scope.value || !token.value) {
        throw new Error("Peridot query scope is unavailable.");
      }
      return fetchSpotifyPlaylistImport(scope.value.serverAddress, token.value);
    },
    enabled: computed(() => Boolean(scope.value && token.value)),
    meta: { persist: true },
  });
  const source = computed(() => query.data.value ?? EMPTY_IMPORT);
  const loaded = computed(() => query.data.value !== undefined);

  function connection() {
    if (!scope.value || !token.value) {
      throw new Error(t("error.connectServer"));
    }
    return { scope: scope.value, token: token.value };
  }

  async function invalidateLibrary() {
    if (!scope.value) return;
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.playlistsRoot(scope.value),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.overview(scope.value),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.likes(scope.value),
      }),
    ]);
  }

  async function load(force = false) {
    if (force || !source.value.importedAt) await query.refetch();
  }

  async function importFile(
    file: File,
  ): Promise<SpotifyPlaylistImportResultResponse> {
    const current = connection();
    const result = await importSpotifyPlaylists(
      current.scope.serverAddress,
      current.token,
      file,
    );
    queryClient.setQueryData(
      queryKeys.spotifyPlaylistImport(current.scope),
      result.source,
    );
    await invalidateLibrary();
    return result;
  }

  async function toggle(playlistId: string, enabled: boolean) {
    const current = connection();
    const key = queryKeys.spotifyPlaylistImport(current.scope);
    const previous =
      queryClient.getQueryData<SpotifyPlaylistImportResponse>(key);
    if (previous) {
      queryClient.setQueryData<SpotifyPlaylistImportResponse>(key, {
        ...previous,
        playlists: previous.playlists.map((playlist) =>
          playlist.playlistId === playlistId
            ? { ...playlist, enabled }
            : playlist,
        ),
      });
    }
    try {
      const response = await updateSpotifyPlaylistVisibility(
        current.scope.serverAddress,
        current.token,
        playlistId,
        enabled,
      );
      queryClient.setQueryData(key, response);
      await invalidateLibrary();
      return response;
    } catch (reason) {
      if (previous) queryClient.setQueryData(key, previous);
      throw reason;
    }
  }

  async function remove() {
    const current = connection();
    await deleteSpotifyPlaylistImport(
      current.scope.serverAddress,
      current.token,
    );
    queryClient.setQueryData(
      queryKeys.spotifyPlaylistImport(current.scope),
      EMPTY_IMPORT,
    );
    await invalidateLibrary();
  }

  async function syncWithLikes(playlistId: string, enabled: boolean) {
    const current = connection();
    const key = queryKeys.spotifyPlaylistImport(current.scope);
    const previous =
      queryClient.getQueryData<SpotifyPlaylistImportResponse>(key);
    if (previous) {
      queryClient.setQueryData<SpotifyPlaylistImportResponse>(key, {
        ...previous,
        playlists: previous.playlists.map((playlist) =>
          playlist.playlistId === playlistId
            ? { ...playlist, syncWithLikes: enabled }
            : playlist,
        ),
      });
    }
    try {
      const response = await updateSpotifyPlaylistLikeSync(
        current.scope.serverAddress,
        current.token,
        playlistId,
        enabled,
      );
      queryClient.setQueryData(key, response);
      await invalidateLibrary();
      return response;
    } catch (reason) {
      if (previous) queryClient.setQueryData(key, previous);
      throw reason;
    }
  }

  async function removePlaylist(playlistId: string) {
    const current = connection();
    const response = await deleteSpotifyPlaylist(
      current.scope.serverAddress,
      current.token,
      playlistId,
    );
    queryClient.setQueryData(
      queryKeys.spotifyPlaylistImport(current.scope),
      response,
    );
    await invalidateLibrary();
    return response;
  }

  return {
    source,
    loaded,
    loading: computed(() =>
      blockingQueryLoading(loaded.value, query.isPending.value),
    ),
    error: computed(() => {
      const reason = query.error.value;
      return reason
        ? visibleQueryError(
            loaded.value,
            errorMessage(reason, "settings.library.spotify.loadError"),
          )
        : null;
    }),
    load,
    importFile,
    toggle,
    syncWithLikes,
    removePlaylist,
    remove,
    messageFor: (reason: unknown) =>
      errorMessage(reason, "settings.library.spotify.importError"),
  };
}
