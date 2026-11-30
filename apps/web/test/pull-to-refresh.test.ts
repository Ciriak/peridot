import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  PULL_TO_REFRESH_MAX_OFFSET_PX,
  PULL_TO_REFRESH_THRESHOLD_PX,
  pullToRefreshAxis,
  pullToRefreshDistance,
  pullToRefreshReady,
} from "../app/lib/pull-to-refresh.ts";

function source(path: string) {
  return readFile(new URL(`../app/${path}`, import.meta.url), "utf8");
}

test("pull-to-refresh locks to the first dominant touch axis", () => {
  assert.equal(pullToRefreshAxis(7, 7), null);
  assert.equal(pullToRefreshAxis(18, 5), "horizontal");
  assert.equal(pullToRefreshAxis(-5, -18), "vertical");
  assert.equal(pullToRefreshAxis(12, 12), "vertical");
});

test("pull-to-refresh maps downward movement to a bounded distance", () => {
  assert.equal(pullToRefreshDistance(24), 0);
  assert.equal(pullToRefreshDistance(-24), 24);
  assert.equal(pullToRefreshDistance(-200), PULL_TO_REFRESH_MAX_OFFSET_PX);
});

test("pull-to-refresh qualifies at the configured threshold", () => {
  assert.equal(pullToRefreshReady(PULL_TO_REFRESH_THRESHOLD_PX - 0.01), false);
  assert.equal(pullToRefreshReady(PULL_TO_REFRESH_THRESHOLD_PX), true);
});

test("the reusable surface only starts from the top on mobile", async () => {
  const component = await source("components/PullToRefresh.vue");

  assert.match(component, /useMediaQuery\(MOBILE_QUERY\)/);
  assert.match(component, /useSwipe\(scrollTarget,/);
  assert.match(component, /passive: true/);
  assert.match(component, /scroll\.scrollTop > 0/);
  assert.match(component, /hasNestedVerticalScroller/);
  assert.match(component, /nextAxis === "horizontal"/);
  assert.match(component, /swipe\.lengthY\.value >= 0/);
  assert.match(component, /event\.preventDefault\(\)/);
  assert.match(component, /pullToRefreshDistance\(swipe\.lengthY\.value\)/);
});

test("the surface refreshes active queries unless a page overrides them", async () => {
  const [component, composable] = await Promise.all([
    source("components/PullToRefresh.vue"),
    source("composables/use-pull-to-refresh.ts"),
  ]);

  assert.match(
    component,
    /queryClient\.refetchQueries\(\{ type: "active" \}\)/,
  );
  assert.match(component, /if \(customHandler\)/);
  assert.match(component, /await customHandler\(\)/);
  assert.match(component, /PULL_TO_REFRESH_REGISTRATION_KEY/);
  assert.match(composable, /inject\(PULL_TO_REFRESH_REGISTRATION_KEY/);
  assert.match(composable, /onScopeDispose\(unregister\)/);
});

test("the indicator shows Peridot's spinner with accessible refresh state", async () => {
  const [component, english] = await Promise.all([
    source("components/PullToRefresh.vue"),
    readFile(new URL("../i18n/locales/en-US.json", import.meta.url), "utf8"),
  ]);
  const messages = JSON.parse(english) as Record<string, string>;

  assert.match(component, /<PeridotSpinner/);
  assert.match(component, /t\('common\.refreshing'\)/);
  assert.match(component, /:aria-busy="refreshing \? 'true' : undefined"/);
  assert.match(component, /motion-reduce:transition-none/);
  assert.equal(messages["common.refreshing"], "Refreshing");
});

test("both layouts wrap their normal mobile content with the shared surface", async () => {
  const [defaultLayout, settingsLayout] = await Promise.all([
    source("layouts/default.vue"),
    source("layouts/settings.vue"),
  ]);

  assert.match(
    defaultLayout,
    /<PullToRefresh :scroll-element="mainScrollElement">/,
  );
  assert.match(defaultLayout, /overflow-y-auto overscroll-y-contain/);
  assert.match(
    settingsLayout,
    /ref="settingsScrollElement"[\s\S]*v-if="!wideContent"[\s\S]*:scroll-element="settingsScrollElement"/,
  );
  assert.match(
    settingsLayout,
    /wideContent\s*\?\s*'overflow-hidden p-0'\s*:\s*'overflow-y-auto overscroll-y-contain p-4 md:p-6'/,
  );
  assert.match(settingsLayout, /<div\s+v-else[\s\S]*<slot \/>/);
});

test("Settings views with non-query state register forced refreshes", async () => {
  const [library, tasks, indexers] = await Promise.all([
    source("pages/settings/library.vue"),
    source("pages/settings/tasks.vue"),
    source("pages/settings/connectors/release-indexers.vue"),
  ]);

  assert.match(library, /usePullToRefresh\(/);
  assert.match(library, /verify\(true\)/);
  assert.match(library, /loadSpotifySource\(true\)/);
  assert.match(tasks, /usePullToRefresh\(/);
  assert.match(tasks, /downloadTasks\.refresh\(true\)/);
  assert.match(tasks, /historyQuery\.refresh\(\)/);
  assert.match(indexers, /usePullToRefresh\(\(\) => load\(true\)\)/);
});
