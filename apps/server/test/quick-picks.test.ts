import assert from "node:assert/strict";
import test from "node:test";
import type { QuickPickListResponse } from "@peridot/contracts";
import { buildApp } from "../src/app.js";
import {
  decayedPlayScore,
  rankQuickPicks,
  type PlayedMediaEvent,
  type PlayedMediaInfo,
} from "../src/quick-picks.js";
import {
  createMemberSession,
  createMediaFixture,
  createTestContext,
  type TestContext,
} from "./helpers.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function track(
  overrides: Partial<PlayedMediaInfo> & Pick<PlayedMediaInfo, "id">,
): PlayedMediaInfo {
  return {
    artist: "Artist",
    album: "Album",
    albumArtist: null,
    albumId: `album-${overrides.id}`,
    metadataArtist: null,
    metadataAlbum: null,
    available: 1,
    ...overrides,
  };
}

function event(playedAt: Date, media: PlayedMediaInfo): PlayedMediaEvent {
  return { playedAt, media };
}

async function createTrack(
  context: TestContext,
  overrides: {
    title: string;
    artist?: string;
    album?: string | null;
    metadataArtist?: string | null;
    metadataAlbum?: string | null;
    available?: number;
  },
) {
  return (
    await createMediaFixture(context, {
      media: {
        title: overrides.title,
        artist: overrides.artist ?? "Play Artist",
        album: overrides.album ?? "Play Album",
        metadataArtist: overrides.metadataArtist ?? null,
        metadataAlbum: overrides.metadataAlbum ?? null,
        available: overrides.available ?? 1,
        durationMs: 60_000,
        trackNumber: 1,
      },
      copy: {
        relativePath: `${overrides.title.toLowerCase().replaceAll(" ", "-")}.mp3`,
      },
    })
  ).media;
}

async function readQuickPicks(
  context: TestContext,
  authorization = context.authorization,
): Promise<QuickPickListResponse> {
  const response = await context.app.inject({
    method: "GET",
    url: "/api/quick-picks",
    headers: authorization,
  });
  assert.equal(response.statusCode, 200);
  return response.json<QuickPickListResponse>();
}

test("decayed play scores halve every seven days", () => {
  const now = new Date("2026-11-11T12:00:00.000Z");
  assert.equal(decayedPlayScore(new Date(now.getTime() + DAY_MS), now), 1);
  assert.equal(decayedPlayScore(now, now), 1);
  assert.equal(
    decayedPlayScore(new Date(now.getTime() - 7 * DAY_MS), now),
    0.5,
  );
  assert.equal(
    decayedPlayScore(new Date(now.getTime() - 14 * DAY_MS), now),
    0.25,
  );
});

test("ranking combines track and album scores with stable ties", () => {
  const now = new Date("2026-11-11T12:00:00.000Z");
  const first = track({
    id: "first",
    album: "Shared",
    albumId: "album-shared",
  });
  const second = track({
    id: "second",
    album: "Shared",
    albumId: "album-shared",
  });
  const third = track({ id: "third", album: "Other" });
  const ranked = rankQuickPicks(
    [
      event(now, first),
      event(new Date(now.getTime() - 7 * DAY_MS), first),
      event(new Date(now.getTime() - DAY_MS), third),
      event(new Date(now.getTime() - 3 * DAY_MS), second),
    ],
    now,
  );

  assert.deepEqual(
    ranked.map((item) => item.key),
    [
      "album:album-shared",
      "media:first",
      "album:album-third",
      "media:third",
      "media:second",
    ],
  );

  const tied = rankQuickPicks(
    [
      event(now, track({ id: "b", album: null })),
      event(now, track({ id: "a", album: null })),
    ],
    now,
  );
  assert.deepEqual(
    tied.map((item) => item.key),
    ["media:a", "media:b"],
  );
});

test("album rankings use metadata identity and omit unavailable tracks", () => {
  const now = new Date("2026-11-11T12:00:00.000Z");
  const ranked = rankQuickPicks(
    [
      event(
        now,
        track({
          id: "matched-a",
          artist: "File Artist",
          album: "File Album",
          metadataArtist: "Matched Artist",
          metadataAlbum: "Matched Album",
          albumArtist: "Matched Artist",
          albumId: "album-matched",
        }),
      ),
      event(
        now,
        track({
          id: "matched-b",
          artist: "File Artist",
          album: "File Album",
          metadataArtist: "Matched Artist",
          metadataAlbum: "Matched Album",
          albumArtist: "Matched Artist",
          albumId: "album-matched",
        }),
      ),
      event(now, track({ id: "unavailable", available: 0 })),
    ],
    now,
  );

  assert.deepEqual(ranked[0], {
    kind: "album",
    key: "album:album-matched",
    albumId: "album-matched",
    title: "Matched Album",
    artist: "Matched Artist",
  });
  assert.equal(
    ranked.some(
      (item) => item.kind === "media" && item.mediaId === "unavailable",
    ),
    false,
  );
});

test("playlist playback starts use the same decayed quick-pick ranking", () => {
  const now = new Date("2026-11-11T12:00:00.000Z");
  const ranked = rankQuickPicks([], now, undefined, [
    {
      playedAt: now,
      playlist: { id: "focus" },
    },
    {
      playedAt: new Date(now.getTime() - 7 * DAY_MS),
      playlist: { id: "focus" },
    },
  ]);

  assert.deepEqual(ranked, [
    {
      kind: "playlist",
      key: "playlist:focus",
      playlistId: "focus",
    },
  ]);
});

test("play starts are authenticated, private, and persist across a restart", async () => {
  const context = await createTestContext();
  let restartedApp: Awaited<ReturnType<typeof buildApp>> | undefined;
  try {
    const available = await createTrack(context, { title: "Available" });
    const unavailable = await createTrack(context, {
      title: "Unavailable",
      available: 0,
    });

    assert.deepEqual(await readQuickPicks(context), { items: [] });
    const anonymous = await context.app.inject({
      method: "POST",
      url: `/api/media/${available.id}/plays`,
    });
    assert.equal(anonymous.statusCode, 401);
    const missing = await context.app.inject({
      method: "POST",
      url: "/api/media/missing/plays",
      headers: context.authorization,
    });
    assert.equal(missing.statusCode, 404);
    const hidden = await context.app.inject({
      method: "POST",
      url: `/api/media/${unavailable.id}/plays`,
      headers: context.authorization,
    });
    assert.equal(hidden.statusCode, 404);

    const recorded = await context.app.inject({
      method: "POST",
      url: `/api/media/${available.id}/plays`,
      headers: context.authorization,
    });
    assert.equal(recorded.statusCode, 201);
    assert.equal(recorded.json().mediaId, available.id);
    await context.app.inject({
      method: "POST",
      url: `/api/media/${available.id}/plays`,
      headers: context.authorization,
    });
    const playCount = await context.database.orm.public.MediaPlayEvent.where({
      mediaId: available.id,
    }).aggregate((aggregate) => ({ count: aggregate.count() }));
    assert.equal(playCount.count, 2);

    const member = await createMemberSession(context);
    assert.deepEqual(await readQuickPicks(context, member), { items: [] });

    await context.app.close();
    restartedApp = await buildApp({
      config: {
        dataDirectory: context.dataDirectory,
        databaseUrl: context.databaseUrl,
        libraryRoot: context.libraryRoot,
        webOrigins: ["http://127.0.0.1:17430"],
      },
      database: context.database,
      logger: false,
    });
    const response = await restartedApp.inject({
      method: "GET",
      url: "/api/quick-picks",
      headers: context.authorization,
    });
    assert.equal(response.statusCode, 200);
    const items = response.json<QuickPickListResponse>().items;
    assert.equal(items[0]?.kind, "album");
    assert.equal(
      items[0]?.kind === "album" && items[0].album.title,
      "Play Album",
    );
    assert.equal(
      items[0]?.kind === "album" && items[0].album.artist,
      "Play Artist",
    );
    assert.equal(items.length, 2);
  } finally {
    await restartedApp?.close();
    await context.close();
  }
});

test("played playlists resolve to quick-pick cards for their owner", async () => {
  const context = await createTestContext();
  try {
    const userId = (await context.database.orm.public.User.firstOrThrow()).id;
    const trackValue = await createTrack(context, { title: "Playlist Song" });
    const playlist = await context.database.orm.public.Playlist.create({
      userId,
      name: "Deep focus",
    });
    await context.database.orm.public.PlaylistItem.create({
      playlistId: playlist.id,
      position: 1,
      identityKey: `catalog:${trackValue.id}`,
      mediaId: trackValue.id,
      snapshotTitle: trackValue.title,
      snapshotArtist: trackValue.artist,
      snapshotAlbum: trackValue.album,
      snapshotDuration: trackValue.durationMs,
    });

    const recorded = await context.app.inject({
      method: "POST",
      url: `/api/playlists/${playlist.id}/plays`,
      headers: context.authorization,
    });
    assert.equal(recorded.statusCode, 201);

    const items = (await readQuickPicks(context)).items;
    const playlistPick = items.find((item) => item.kind === "playlist");
    assert.ok(playlistPick?.kind === "playlist");
    assert.equal(playlistPick.playlist.id, playlist.id);
    assert.equal(playlistPick.playlist.name, "Deep focus");
    assert.equal(playlistPick.playlist.trackCount, 1);
    assert.equal(playlistPick.playlist.availableTrackCount, 1);

    const account = await context.database.orm.public.PlaylistAccount.create({
      userId,
      kind: "spotify-export",
      name: "Spotify",
    });
    const link = await context.database.orm.public.PlaylistLink.create({
      playlistId: playlist.id,
      accountId: account.id,
      externalPlaylistId: "deep-focus",
      syncMode: "import",
      enabled: 0,
    });
    assert.deepEqual(await readQuickPicks(context), { items: [] });

    await context.database.orm.public.PlaylistLink.where({
      id: link.id,
    }).update({
      enabled: 1,
    });
    const visibleAgain = (await readQuickPicks(context)).items;
    assert.equal(
      visibleAgain.some(
        (item) => item.kind === "playlist" && item.playlistId === playlist.id,
      ),
      true,
    );

    const member = await createMemberSession(context);
    assert.deepEqual(await readQuickPicks(context, member), { items: [] });
    const forbidden = await context.app.inject({
      method: "POST",
      url: `/api/playlists/${playlist.id}/plays`,
      headers: member,
    });
    assert.equal(forbidden.statusCode, 404);
  } finally {
    await context.close();
  }
});

test("quick picks return at most eight mixed items", async () => {
  const context = await createTestContext();
  try {
    const userId = (await context.database.orm.public.User.firstOrThrow()).id;
    await Promise.all(
      Array.from({ length: 5 }, async (_, index) => {
        const trackValue = await createTrack(context, {
          title: `Track ${index + 1}`,
          album: `Album ${index + 1}`,
        });
        await context.database.orm.public.MediaPlayEvent.create({
          userId,
          mediaId: trackValue.id,
          playedAt: new Date(Date.now() - index * DAY_MS),
        });
      }),
    );

    const response = await readQuickPicks(context);
    assert.equal(response.items.length, 8);
    assert.deepEqual(
      response.items.map((item) => item.kind),
      ["album", "media", "album", "media", "album", "media", "album", "media"],
    );
  } finally {
    await context.close();
  }
});
