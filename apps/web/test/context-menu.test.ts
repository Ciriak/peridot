import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("track rows expose a Reka context menu with playback, favorites, offline storage, downloads, and navigation", async () => {
  const [menu, trackTable, library, album, artist] = await Promise.all([
    readFile(
      new URL("../app/components/TrackContextMenu.vue", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../app/components/TrackTable.vue", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../app/components/LibraryScreen.vue", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../app/pages/albums/[album].vue", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../app/pages/artists/[artist].vue", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(
    menu,
    /@peridot\/ui\/components\/ui\/context-menu/,
    "Context menu primitives come from the shared shadcn-vue layer",
  );
  assert.match(menu, /<ContextMenuTrigger as-child>/);
  assert.match(
    menu,
    /<ContextMenuItem :disabled="!playable" @select="emit\('play'\)">/,
  );
  assert.match(menu, /useLikes\(\)/);
  assert.match(menu, /toggleLike\(\{ kind: 'media', mediaId: mediaId \}\)/);
  assert.match(menu, /useOfflineTracks\(\)/);
  assert.match(menu, /saveOffline\(track\)/);
  assert.match(menu, /removeOffline\(track\.id\)/);
  assert.match(menu, /notifyOfflineTrackRemoveFailed\(/);
  assert.doesNotMatch(menu, /notifyOfflineTrackSaved/);
  assert.match(menu, /context\.makeAvailableOffline/);
  assert.match(menu, /context\.removeOfflineCopy/);
  assert.match(
    menu,
    /isSavedOffline\(mediaId\)\s+\?\s+['"]text-primary['"]\s+:\s+['"]text-muted-foreground['"]/,
    "The saved offline icon uses the primary color",
  );
  assert.match(menu, /downloadTrack\(track\.id\)/);
  assert.doesNotMatch(menu, /usePluginProviders|fetchSimilarPluginTracks/);
  assert.doesNotMatch(menu, /context\.listenSimilar|similarProviders/);
  assert.match(menu, /context\.goToAlbum/);
  assert.match(menu, /<Icon :icon="icons\.album" aria-hidden="true" \/>/);
  assert.match(menu, /context\.goToArtist/);
  assert.match(menu, /context\.goToArtists/);
  assert.match(menu, /v-for="artist in artists"/);
  assert.match(menu, /v-else-if="music && artists\.length > 1"/);
  assert.match(menu, /context\.matchedWith/);
  assert.match(menu, /context\.metadataCorrect/);
  assert.match(menu, /context\.metadataRestore/);
  assert.match(menu, /listMetadataCandidates/);
  assert.match(menu, /applyTrackMetadata/);
  assert.match(menu, /revertTrackMetadata/);
  assert.match(menu, /context\.metadataSearchLabel/);
  assert.match(menu, /externalTrackId/);
  assert.match(menu, /candidate\.details/);
  assert.match(menu, /genres: candidate\.genres/);
  assert.match(menu, /context\.metadataGenres/);
  assert.match(menu, /track: MediaResponse \| null/);
  assert.match(menu, /fallbackTitle\?: string/);
  assert.match(menu, /context\.noPlayableFile/);
  assert.match(menu, /context\.search/);
  assert.match(menu, /buildSearchHistoryLocation\(/);
  assert.match(
    menu,
    /buildSearchHistoryLocation\(\{ tab: "external" \}, title\.value\)/,
  );
  assert.match(
    menu,
    /<ContextMenuItem v-if="!playable" as-child>\s*<NuxtLink :to="searchLocation">/,
  );
  assert.doesNotMatch(
    trackTable,
    /track\.genres|trackTable\.genres/,
    "Track lists do not render genre categories beside artists",
  );

  const offlineActionIndex = menu.indexOf('@select="toggleOffline"');
  const downloadActionIndex = menu.indexOf('@select="download"');
  assert.ok(
    offlineActionIndex > -1,
    "The track context menu exposes an offline-storage action",
  );
  assert.ok(
    downloadActionIndex > offlineActionIndex,
    "Make available offline appears above the browser download action",
  );

  assert.match(trackTable, /<TrackContextMenu/);
  assert.match(trackTable, /@play="playFromList\(item\.track, true\)"/);
  assert.match(
    trackTable,
    /playCollection\(\s*props\.tracks\.filter\(\(candidate\) => !isUnavailable\(candidate\)\),\s*track\.id,?\s*\)/,
    "Playing a row queues the complete playable displayed track list",
  );

  for (const [name, source, variant] of [
    ["library", library, "library"],
    ["album", album, "album"],
    ["artist", artist, "artist"],
  ] as const) {
    assert.match(
      source,
      new RegExp(`<TrackTable[^>]*variant="${variant}"`),
      `${name} uses the shared track table`,
    );
  }
});

test("all track list rows open their track menu while catalog links keep their own menus", async () => {
  const [trackTable, playlistTracks, rowMenu, artistLink, albumLink] =
    await Promise.all([
      readFile(
        new URL("../app/components/TrackTable.vue", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("../app/components/PlaylistTrackList.vue", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("../app/components/TrackRowContextMenu.vue", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("../app/components/ArtistLink.vue", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("../app/components/AlbumLink.vue", import.meta.url),
        "utf8",
      ),
    ]);

  assert.match(
    trackTable,
    /<TrackContextMenu[\s\S]*:role="isSearch \? 'listitem' : 'row'"[\s\S]*<TrackArtistLinks[\s\S]*<AlbumLink[\s\S]*<\/TrackContextMenu>/,
    "The whole catalog track row is a context-menu trigger",
  );
  assert.match(
    playlistTracks,
    /<MediaRowContextMenu\s+v-for="[^"]*virtualRows"[\s\S]*:entry="entry"[\s\S]*role="listitem"[\s\S]*<TrackArtistLinks[\s\S]*<AlbumLink[\s\S]*<\/MediaRowContextMenu>/,
    "The whole playlist track row is a context-menu trigger, including unavailable entries",
  );
  assert.doesNotMatch(
    playlistTracks,
    /<TrackContextMenu/,
    "The playlist artwork is not the only context-menu trigger",
  );
  assert.match(
    rowMenu,
    /<TrackContextMenu\s+:track="entry\.media"[\s\S]*:fallback-title="entry\.title"[\s\S]*:fallback-artist="entry\.artist"/,
    "Resolved and unresolved playlist entries use the same track menu",
  );
  assert.match(
    rowMenu,
    /<slot \/>/,
    "The playlist row content remains inside the shared menu trigger",
  );
  assert.doesNotMatch(rowMenu, /v-if="entry\.media"/);
  assert.match(
    artistLink,
    /@contextmenu\.stop/,
    "Artist links stop bubbling so the artist menu remains authoritative",
  );
  assert.match(
    albumLink,
    /@contextmenu\.stop/,
    "Album links stop bubbling so the album menu remains authoritative",
  );
});

test("album and artist cards expose collection-aware context menus", async () => {
  const [albumMenu, artistMenu, catalogCard, artistCard, albumPage] =
    await Promise.all([
      readFile(
        new URL("../app/components/AlbumContextMenu.vue", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("../app/components/ArtistContextMenu.vue", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("../app/components/CatalogCard.vue", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("../app/components/ArtistCard.vue", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("../app/pages/albums/[album].vue", import.meta.url),
        "utf8",
      ),
    ]);

  for (const menu of [albumMenu, artistMenu]) {
    assert.match(menu, /@peridot\/ui\/components\/ui\/context-menu/);
    assert.match(menu, /<ContextMenuTrigger as-child>/);
    assert.match(menu, /useLikes\(\)/);
    assert.match(menu, /useLibraryPlayer\(\)/);
    assert.match(menu, /loadCollectionTracks\(/);
  }

  assert.match(albumMenu, /albumId: props\.album\.id/);
  assert.match(albumMenu, /context\.likeAlbum/);
  assert.match(albumMenu, /context\.unlikeAlbum/);
  assert.match(
    albumMenu,
    /const albumMenuRoute = computed\([\s\S]*placeholderAlbumRoute\(props\.album\)[\s\S]*albumRoute\(props\.album\)/,
  );
  assert.match(albumMenu, /context\.openAlbum/);
  assert.match(
    albumMenu,
    /<NuxtLink :to="albumMenuRoute">\s+<Icon :icon="icons\.album"/,
  );
  assert.match(albumMenu, /useOfflineAlbum\(\(\) => props\.album\)/);
  assert.match(albumMenu, /@select="toggleAlbumOffline"/);
  assert.match(albumMenu, /t\("albumOffline\.remove"\)/);
  assert.match(
    albumMenu,
    /albumSavedOffline\s+\?\s+['"]text-primary['"]\s+:\s+['"]text-muted-foreground['"]/,
    "The saved offline album icon uses the primary color",
  );

  assert.match(artistMenu, /artistId: artistSummary\.value\.id/);
  assert.match(artistMenu, /context\.likeArtist/);
  assert.match(artistMenu, /context\.unlikeArtist/);
  assert.match(
    artistMenu,
    /const artistMenuRoute = computed\([\s\S]*placeholderArtistRoute\(referenceName\.value\)[\s\S]*artistRoute\(artistSummary\.value\)/,
  );
  assert.match(artistMenu, /<NuxtLink :to="artistMenuRoute">/);
  assert.match(artistMenu, /context\.openArtist/);
  assert.match(artistMenu, /listArtistMetadataCandidates\(/);
  assert.match(artistMenu, /applyArtistMetadata\(/);
  assert.match(artistMenu, /revertArtistMetadata\(/);
  assert.match(artistMenu, /context\.artistMetadataMatch/);
  assert.match(artistMenu, /context\.artistPortraitAvailable/);

  assert.match(
    catalogCard,
    /if \(album\.value\) return AlbumContextMenu;[\s\S]*if \(track\.value\) return TrackContextMenu;[\s\S]*return PlaylistContextMenu;/,
    "The shared card selects its context menu by item type",
  );
  assert.doesNotMatch(
    catalogCard,
    /<AlbumOfflineButton[\s\S]*:album="album"[\s\S]*compact[\s\S]*overlay/,
    "Album cards do not duplicate the album-header offline action",
  );
  assert.match(
    artistCard,
    /<ArtistContextMenu[\s\S]*<article[\s\S]*<NuxtLink/,
    "The entire artist card is the context-menu trigger",
  );
  assert.match(
    albumPage,
    /<AlbumContextMenu :album="album" :placeholder="spotifyPlaceholder">\s+<section\s+aria-labelledby="album-heading"/,
    "The entire album header card is the context-menu trigger",
  );
});
