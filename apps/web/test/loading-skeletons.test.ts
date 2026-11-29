import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

function source(path: string) {
  return readFile(new URL(`../app/${path}`, import.meta.url), "utf8");
}

function visibleLoadingCopy(sourceText: string) {
  return sourceText
    .split("\n")
    .filter(
      (line) =>
        line.includes("{{") &&
        /\b(?:loading|searching|pleaseWait)\b/iu.test(line),
    );
}

test("initial route loads use layout skeletons instead of visible loading copy", async () => {
  const [
    home,
    albums,
    albumDetail,
    artists,
    artistDetail,
    playlists,
    playlistDetail,
    audiobooks,
    podcasts,
    mediaCollectionDetail,
    search,
    externalResults,
    sidebarQuickPicks,
    libraryScreen,
  ] = await Promise.all([
    source("pages/index.vue"),
    source("pages/albums/index.vue"),
    source("pages/albums/[album].vue"),
    source("pages/artists/index.vue"),
    source("pages/artists/[artist].vue"),
    source("pages/playlists/index.vue"),
    source("pages/playlists/[playlist].vue"),
    source("pages/audiobooks/index.vue"),
    source("pages/podcasts/index.vue"),
    source("components/MediaCollectionDetail.vue"),
    source("pages/search.vue"),
    source("components/ExternalResults.vue"),
    source("components/SidebarQuickPicks.vue"),
    source("components/LibraryScreen.vue"),
  ]);

  for (const page of [home, albums, artists, playlists, audiobooks, podcasts]) {
    assert.match(page, /CardGridSkeleton/);
  }
  for (const detail of [
    albumDetail,
    artistDetail,
    playlistDetail,
    mediaCollectionDetail,
  ]) {
    assert.match(detail, /DetailSkeleton/);
  }
  assert.match(search, /ListSkeleton/);
  assert.match(externalResults, /ListSkeleton/);
  assert.match(sidebarQuickPicks, /ListSkeleton/);
  assert.match(libraryScreen, /ListSkeleton/);

  for (const page of [
    home,
    albums,
    albumDetail,
    artists,
    artistDetail,
    playlists,
    playlistDetail,
    audiobooks,
    podcasts,
    mediaCollectionDetail,
    search,
    externalResults,
    sidebarQuickPicks,
    libraryScreen,
  ]) {
    assert.deepEqual(visibleLoadingCopy(page), []);
  }
});

test("initial settings loads use the shared skeleton layouts", async () => {
  const pages = await Promise.all([
    source("pages/settings/overview.vue"),
    source("pages/settings/server.vue"),
    source("pages/settings/users.vue"),
    source("pages/settings/tasks.vue"),
    source("pages/settings/medias.vue"),
    source("pages/settings/library.vue"),
    source("pages/settings/connectors/library-sources.vue"),
    source("pages/settings/connectors/metadata-providers.vue"),
    source("pages/settings/connectors/release-indexers.vue"),
    source("pages/settings/connectors/download-clients.vue"),
  ]);

  for (const page of pages) {
    assert.match(page, /Skeleton|ListSkeleton/);
    assert.deepEqual(visibleLoadingCopy(page), []);
  }
});

test("shared skeleton layouts keep visible status while hiding placeholder shapes", async () => {
  const [cards, list, detail] = await Promise.all([
    source("components/CardGridSkeleton.vue"),
    source("components/ListSkeleton.vue"),
    source("components/DetailSkeleton.vue"),
  ]);

  for (const component of [cards, detail]) {
    assert.match(component, /role="status"/);
    assert.match(component, /class="sr-only"/);
    assert.match(component, /aria-hidden="true"/);
  }
  assert.match(list, /:role="label \? 'status' : undefined"/);
  assert.match(list, /class="sr-only"/);
  assert.match(list, /aria-hidden="true"/);
});
