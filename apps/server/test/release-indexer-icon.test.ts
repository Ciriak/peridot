import assert from "node:assert/strict";
import test from "node:test";
import { releaseIndexerFaviconUrl } from "../src/release-indexer-icon.js";

test("release indexer favicons expose only the indexer origin", () => {
  assert.equal(
    releaseIndexerFaviconUrl(
      "https://user:secret@tracker.example:8443/prowlarr/1/api?apikey=private",
    ),
    "https://tracker.example:8443/favicon.ico",
  );
  assert.equal(
    releaseIndexerFaviconUrl("http://tracker.example/feed"),
    "http://tracker.example/favicon.ico",
  );
});

test("release indexer favicons fall back when the feed URL is unusable", () => {
  assert.equal(releaseIndexerFaviconUrl(null), null);
  assert.equal(releaseIndexerFaviconUrl("not a URL"), null);
  assert.equal(releaseIndexerFaviconUrl("file:///private/feed.xml"), null);
});
