import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import type { MediaResponse } from "@peridot/contracts";
import { ref } from "vue";
import { useInteractionFrozenList } from "../app/composables/use-interaction-frozen-list.ts";
import {
  quickPickArtistNames,
  resolveQuickPicks,
} from "../app/lib/quick-picks.ts";

const tracks: MediaResponse[] = [
  {
    id: "track-a",
    title: "Opening",
    artist: "Elliot Lake",
    artists: ["Elliot Lake"],
    album: "Night Sessions",
    albumId: "album-night-sessions",
    discNumber: 1,
    trackNumber: 1,
    durationMs: 180_000,
    mimeType: "audio/mpeg",
    available: true,
    coverUrl: "/api/media/track-a/cover",
    metadata: null,
    liked: false,
  },
  {
    id: "track-b",
    title: "Closing",
    artist: "Elliot Lake",
    artists: ["Elliot Lake"],
    album: "Night Sessions",
    albumId: "album-night-sessions",
    discNumber: 1,
    trackNumber: 2,
    durationMs: 200_000,
    mimeType: "audio/mpeg",
    available: true,
    coverUrl: null,
    metadata: null,
    liked: false,
  },
];

test("quick pick responses preserve server-resolved track, album, and playlist data", () => {
  const resolved = resolveQuickPicks([
    {
      kind: "media",
      key: "media:track-b",
      mediaId: "track-b",
      media: tracks[1]!,
    },
    {
      kind: "album",
      key: "album:album-night-sessions",
      title: "Night Sessions",
      artist: "Elliot Lake",
      album: {
        id: "album-night-sessions",
        title: "Night Sessions",
        artist: "Elliot Lake",
        artists: ["Elliot Lake"],
        coverUrl: "/api/media/track-a/cover",
        trackCount: 2,
        durationMs: 380_000,
        releaseYear: null,
        liked: false,
      },
    },
    {
      kind: "playlist",
      key: "playlist:playlist-focus",
      title: "Deep focus",
      playlistId: "playlist-focus",
      playlist: {
        id: "playlist-focus",
        kind: "manual",
        name: "Deep focus",
        trackCount: 12,
        availableTrackCount: 10,
        durationMs: 2_400_000,
        coverUrls: ["/api/media/track-a/cover"],
        liked: false,
        containsTrack: false,
        createdAt: "2026-11-01T12:00:00.000Z",
        updatedAt: "2026-11-02T12:00:00.000Z",
      },
    },
  ]);

  assert.deepEqual(
    resolved.map((item) => item.kind),
    ["media", "album", "playlist"],
  );
  assert.equal(
    resolved[0]?.kind === "media" ? resolved[0].media.title : null,
    "Closing",
  );
  assert.equal(
    resolved[0]?.kind === "media" ? resolved[0].media.coverUrl : null,
    null,
  );
  assert.deepEqual(
    resolved[1]?.kind === "album" ? resolved[1].album.trackCount : 0,
    2,
  );
  assert.deepEqual(resolved[0] ? quickPickArtistNames(resolved[0]) : [], [
    "Elliot Lake",
  ]);
  assert.deepEqual(resolved[1] ? quickPickArtistNames(resolved[1]) : [], [
    "Elliot Lake",
  ]);
  assert.deepEqual(resolved[2] ? quickPickArtistNames(resolved[2]) : [], []);
  assert.deepEqual(
    quickPickArtistNames({
      kind: "media",
      key: "media:collaboration",
      media: { ...tracks[0]!, artists: ["Elliot Lake", "Óra"] },
      mediaId: "collaboration",
    }),
    ["Elliot Lake", "Óra"],
  );
});

test("quick pick order stays frozen while pointer and focus interactions overlap", () => {
  const source = ref<readonly string[]>(["first"]);
  const list = useInteractionFrozenList(source);

  list.beginPointerInteraction();
  source.value = ["second"];
  assert.deepEqual(list.items.value, ["first"]);

  list.beginFocusInteraction();
  list.endPointerInteraction();
  assert.deepEqual(list.items.value, ["first"]);

  source.value = ["third"];
  list.endFocusInteraction();
  assert.deepEqual(list.items.value, ["third"]);
});

test("the sidebar renders linked, context-aware quick picks", async () => {
  const [layout, sidebar, tile, content, composer, client] = await Promise.all([
    readFile(new URL("../app/layouts/default.vue", import.meta.url), "utf8"),
    readFile(
      new URL("../app/components/SidebarQuickPicks.vue", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../app/components/QuickPickTile.vue", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../app/components/QuickPickTileContent.vue", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../app/composables/use-quick-picks.ts", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../app/lib/peridot-client.ts", import.meta.url), "utf8"),
  ]);

  assert.match(layout, /import SidebarQuickPicks/);
  assert.match(layout, /<SidebarQuickPicks \/>/);
  assert.doesNotMatch(layout, />Your library</);
  assert.doesNotMatch(layout, /libraryLoading \? "Loading…"/);
  assert.match(sidebar, /quickPicks\.title/);
  assert.match(sidebar, /flex flex-col gap-2/);
  assert.doesNotMatch(sidebar, /grid-cols-2/);
  assert.match(sidebar, /quickPicks\.empty/);
  assert.match(sidebar, /resolveQuickPicks\(items\.value\)/);
  assert.match(sidebar, /useInteractionFrozenList\(resolvedItems\)/);
  assert.match(sidebar, /@pointerenter="beginPointerInteraction"/);
  assert.match(sidebar, /@pointerleave="endPointerInteraction"/);
  assert.match(sidebar, /@focusin="beginFocusInteraction"/);
  assert.match(sidebar, /@focusout="handleFocusOut"/);
  assert.match(tile, /import TrackContextMenu/);
  assert.match(tile, /import AlbumContextMenu/);
  assert.match(tile, /import PlaylistContextMenu/);
  assert.match(
    tile,
    /<TrackContextMenu[\s\S]*:track="item\.media"[\s\S]*@play="toggleItemPlayback"/,
  );
  assert.match(
    tile,
    /<AlbumContextMenu v-else-if="item\.kind === 'album'" :album="item\.album">/,
  );
  assert.match(
    tile,
    /<PlaylistContextMenu[\s\S]*:playlist="item\.playlist"[\s\S]*@play="toggleItemPlayback"/,
  );
  assert.equal(tile.match(/<QuickPickTileContent/g)?.length, 3);
  assert.match(tile, /props\.item\.kind === "media"[\s\S]*?media\.coverUrl/);
  assert.match(
    tile,
    /props\.item\.kind === "playlist"[\s\S]*?playlist\.coverUrls/,
  );
  assert.match(content, /props\.coverUrl/);
  assert.match(content, /group\/quick-pick/);
  assert.doesNotMatch(content, /props\.layout|aspect-square h-auto w-full/);
  assert.doesNotMatch(tile, /layout\?: "tile" \| "card"/);
  assert.match(content, /cursor-pointer/);
  assert.match(content, /group-hover\/quick-pick:opacity-100/);
  assert.match(content, /group-focus-within\/quick-pick:opacity-100/);
  assert.match(content, /activeItem && playing \? icons\.pause : icons\.play/);
  assert.match(tile, /play\(props\.item\.media\)/);
  assert.match(
    tile,
    /const target = albumTarget\.value \?\? playlistTarget\.value[\s\S]*?toggleCollectionPlayback\([\s\S]*?target,[\s\S]*?props\.item\.kind === "album" \? albumTracks : playlistTracks/,
    "Album and playlist quick picks use optimistic collection playback targets",
  );
  assert.match(tile, /togglePlayback\(\)/);
  assert.match(
    tile,
    /async function toggleItemPlayback\(\) \{[\s\S]*?if \(props\.item\.kind === "media"\)[\s\S]*?play\(props\.item\.media\);[\s\S]*?await toggleCollectionPlayback\([\s\S]*?target,[\s\S]*?props\.item\.kind === "album" \? albumTracks : playlistTracks/,
    "A quick pick starts collections immediately and handles direct tracks synchronously",
  );
  assert.match(
    tile,
    /t\("quickPicks\.playAlbum", \{ title: title\.value \}\)/,
    "Album quick pick labels explain that playback starts from the first track",
  );
  assert.match(
    content,
    /quickPickArtistNames\(props\.item\)/,
    "Artist credits use the server-resolved credit list",
  );
  assert.doesNotMatch(tile, /item\.kind === "media" \? "Track" : "Album"/);
  assert.match(
    content,
    /props\.item\.kind === "media"[\s\S]*?icons\.music[\s\S]*?props\.item\.kind === "album"[\s\S]*?icons\.album[\s\S]*?icons\.playlist/,
  );
  assert.match(
    content,
    /item\.kind === 'album' \? icons\.album : icons\.music/,
  );
  assert.match(content, /size-3 shrink-0 text-muted-foreground/);
  assert.match(
    content,
    /trackAlbumTitleRoute\(props\.item\.media\) \?\?[\s\S]*artistRoute\(\{ name: props\.item\.media\.artist \}\)[\s\S]*albumRoute\(props\.item\.album\)[\s\S]*\/playlists\/\$\{props\.item\.playlist\.id\}/,
    "Track, album, and playlist names link to their detail pages",
  );
  assert.match(
    content,
    /<NuxtLink[\s\S]*<Icon[\s\S]*\{\{ title \}\}/,
    "The type icon is part of the name link",
  );
  assert.match(content, /<TrackArtistLinks :artists="artistNames" \/>/);
  assert.equal(content.match(/<Button\b/g)?.length, 1);
  const buttonStart = content.indexOf("<Button");
  const buttonEnd = content.indexOf("</Button>");
  assert.ok(buttonStart >= 0 && buttonEnd > buttonStart);
  assert.ok(content.indexOf("<FadeInImage") > buttonStart);
  assert.ok(content.indexOf("<FadeInImage") < buttonEnd);
  assert.ok(content.indexOf("{{ title }}") > buttonEnd);
  assert.match(composer, /watch\(playHistoryVersion/);
  assert.match(composer, /fetchQuickPicks/);
  assert.match(
    client,
    /\/api\/media\/\$\{encodeURIComponent\(mediaId\)\}\/plays/,
  );
  assert.match(client, /\/api\/quick-picks/);
});
