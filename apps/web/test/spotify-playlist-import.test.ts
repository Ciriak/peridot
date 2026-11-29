import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  artistCreditsMatch,
  isPlaceholderAlbum,
  isPlaceholderArtist,
  placeholderAlbumRoute,
  placeholderAlbumSummary,
  placeholderArtistRoute,
  placeholderArtistSummary,
} from "../app/lib/library.ts";

async function source(relativePath: string): Promise<string> {
  return readFile(new URL(relativePath, import.meta.url), "utf8");
}

test("Library settings expose Spotify import actions and per-playlist controls", async () => {
  const page = await source("../app/pages/settings/library.vue");

  assert.match(page, /settings\.library\.spotify\.title/);
  assert.match(page, /href="https:\/\/exportify\.app\/"/);
  assert.match(page, /target="_blank"/);
  assert.match(page, /rel="noopener noreferrer"/);
  assert.match(page, /type="file"/);
  assert.match(page, /accept="\.csv,\.zip,text\/csv,application\/zip"/);
  assert.match(
    page,
    /settings\.library\.spotify\.exportLink[\s\S]*@click="chooseSpotifyFile"/,
  );
  assert.doesNotMatch(page, /settings\.library\.spotify\.file(?:Help)?/);
  assert.match(page, /importSpotify/);
  assert.match(page, /v-for="playlist in spotifySource\.playlists"/);
  assert.match(page, /<Switch[\s\S]*:model-value="playlist\.enabled"/);
  assert.match(page, /settings\.library\.spotify\.visibility/);
  assert.match(page, /DropdownMenuCheckboxItem/);
  assert.match(page, /settings\.library\.spotify\.syncWithLikes/);
  assert.match(page, /v-if="playlist\.syncWithLikes"/);
  assert.match(page, /settings\.library\.spotify\.syncedWithLikes/);
  assert.match(page, /:icon="icons\.heartFilled"/);
  assert.match(page, /changeSpotifyLikeSync/);
  assert.match(page, /settings\.library\.spotify\.delete/);
  assert.match(page, /askDeleteSpotifyPlaylist/);
  assert.match(
    page,
    /<\/ul>[\s\S]*variant="destructive"[\s\S]*settings\.library\.spotify\.remove/,
  );
  assert.match(page, /spotifyRemoveOpen/);
});

test("Spotify playlist mutations persist optimistic state and invalidate library queries", async () => {
  const composable = await source(
    "../app/composables/use-spotify-playlist-import.ts",
  );
  const client = await source("../app/lib/peridot-client.ts");

  assert.match(client, /new FormData\(\)/);
  assert.match(client, /form\.set\("file", file, file\.name\)/);
  assert.match(client, /init\.body instanceof FormData/);
  assert.match(client, /\/api\/playlist-imports\/spotify/);
  assert.match(client, /body: JSON\.stringify\(\{ syncWithLikes \}\)/);
  assert.match(
    client,
    /\/api\/playlist-imports\/spotify\/playlists\/\$\{encodeURIComponent\(playlistId\)\}/,
  );
  assert.match(composable, /queryKeys\.spotifyPlaylistImport/);
  assert.match(composable, /queryKeys\.playlistsRoot/);
  assert.match(composable, /queryKeys\.likes/);
  assert.match(composable, /queryKeys\.overview/);
  assert.match(composable, /async function syncWithLikes/);
  assert.match(composable, /async function removePlaylist/);
  assert.match(
    composable,
    /queryClient\.setQueryData<SpotifyPlaylistImportResponse>/,
  );
  assert.match(
    composable,
    /if \(previous\) queryClient\.setQueryData\(key, previous\)/,
  );
});

test("imported playlists use the read-only playlist detail presentation", async () => {
  const [page, menu, trackList] = await Promise.all([
    source("../app/pages/playlists/[playlist].vue"),
    source("../app/components/PlaylistContextMenu.vue"),
    source("../app/components/PlaylistTrackList.vue"),
  ]);

  assert.match(
    page,
    /const imported = computed\(\(\) => playlist\.value\?\.kind === "external"\)/,
  );
  assert.match(page, /searchable\.value/);
  assert.match(page, /!automatic && !imported/);
  assert.match(page, /:read-only="automatic \|\| imported"/);
  assert.match(page, /page\.playlist\.importedLabel/);
  assert.match(page, /:icon="icons\.spotify"/);
  assert.match(page, /page\.playlist\.importedFrom/);
  assert.match(page, /const importedSource = computed/);
  assert.match(page, /page\.playlist\.importedEmptyTitle/);
  assert.match(
    menu,
    /const editable = computed\(\(\) => !automatic\.value && !imported\.value\)/,
  );
  assert.match(menu, /<PlaylistNameDialog[\s\S]*v-if="editable"/);
  assert.match(menu, /<PlaylistDeleteDialog[\s\S]*v-if="editable"/);
  assert.match(
    trackList,
    /!entry\.media && entry\.artists\.length[\s\S]*:artists="[\s\S]*entry\.artists/,
  );
  assert.match(trackList, /:placeholder="!entry\.media"/);
  assert.doesNotMatch(
    page,
    /v-if="!automatic"\s+variant="ghost"\s+size="icon-lg"/,
  );
});

test("Spotify artist and album references resolve to available placeholders", async () => {
  const artist = placeholderArtistSummary("Paul Lipson");
  assert.equal(artist.available, true);
  assert.equal(isPlaceholderArtist(artist), true);
  assert.equal(
    placeholderArtistRoute("Paul Lipson"),
    "/artists/Paul%20Lipson?source=spotify",
  );

  const album = placeholderAlbumSummary("Andor", "Paul Lipson;Lennie Moore");
  assert.equal(album.available, true);
  assert.deepEqual(album.artists, ["Paul Lipson", "Lennie Moore"]);
  assert.equal(isPlaceholderAlbum(album), true);
  assert.equal(
    artistCreditsMatch("Paul Lipson;Lennie Moore", "Lennie Moore, Paul Lipson"),
    true,
  );
  assert.equal(
    placeholderAlbumRoute(album),
    "/albums/Andor?artist=Paul%20Lipson%3BLennie%20Moore&source=spotify",
  );

  const [artistPage, albumPage] = await Promise.all([
    source("../app/pages/artists/[artist].vue"),
    source("../app/pages/albums/[album].vue"),
  ]);
  assert.match(artistPage, /placeholderArtistSummary\(requestedName\)/);
  assert.match(artistPage, /page\.artist\.spotifyPlaceholder/);
  assert.match(
    albumPage,
    /placeholderAlbumSummary\(requestedTitle, requestedArtist\)/,
  );
  assert.match(albumPage, /page\.album\.spotifyPlaceholder/);
});
