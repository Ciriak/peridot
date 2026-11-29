import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("collection counts use exact totals beside section headings", async () => {
  const pages = await Promise.all(
    [
      "../app/pages/albums/index.vue",
      "../app/pages/artists/index.vue",
      "../app/pages/audiobooks/index.vue",
      "../app/pages/podcasts/index.vue",
      "../app/pages/playlists/index.vue",
      "../app/components/LibraryScreen.vue",
      "../app/pages/search.vue",
      "../app/pages/artists/[artist].vue",
    ].map((path) => readFile(new URL(path, import.meta.url), "utf8")),
  );

  for (const page of pages.filter((_, index) => index !== 6)) {
    assert.match(
      page,
      /<div class="flex flex-wrap items-center gap-2">\s*<h2/,
      "The count badge follows its section heading instead of occupying the far edge",
    );
    assert.doesNotMatch(
      page,
      /hasMore[^\n]*\?[^\n]*"\+"/,
      "Collection headers do not append a pagination placeholder to the count",
    );
  }

  for (const page of pages.slice(0, 5)) {
    assert.match(
      page,
      /<Skeleton v-if="loading" class="h-5 w-10 rounded-full" \/>/,
      "Initial count loading uses a placeholder in the badge position",
    );
    assert.match(
      page,
      /<Badge v-else variant="secondary">\{\{ totalCount \}\}<\/Badge>/,
    );
  }
  assert.match(pages[5]!, /t\("count\.track", \{ count: totalCount \}/);
  assert.match(pages[6]!, /count: displayedArtistResults\.length/);
  assert.match(pages[6]!, /count: displayedAudiobookResults\.length/);
  assert.match(pages[6]!, /count: displayedPodcastResults\.length/);
  assert.doesNotMatch(pages[6]!, /totalCount: albumTotalCount/);
  assert.match(pages[6]!, /displayedArtistResults\.length/);
  assert.match(pages[6]!, /displayedAudiobookResults\.length/);
  assert.match(pages[6]!, /displayedPodcastResults\.length/);
  assert.match(pages[7]!, /totalCount: albumTotalCount/);
  assert.match(pages[7]!, /totalCount: trackTotalCount/);
});
