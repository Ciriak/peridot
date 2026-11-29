import assert from "node:assert/strict";
import { test } from "node:test";
import type { TaskResponse } from "@peridot/contracts";
import sharp from "sharp";
import { createJellyfinIntegration } from "../src/jellyfin/index.js";
import { LibraryScanner } from "../src/library-scanner.js";
import { createTestContext, waitForScan, waitForTask } from "./helpers.js";

const API_KEY = "jellyfin-secret-api-key";
const AUDIO_ID = "11111111-1111-1111-1111-111111111111";
const ALBUM_ID = "22222222-2222-2222-2222-222222222222";
const JPEG = await sharp({
  create: {
    background: "#00a63e",
    channels: 3,
    height: 32,
    width: 32,
  },
})
  .jpeg({ quality: 75 })
  .toBuffer();
const AUDIO = Buffer.from("jellyfin-audio-bytes");
const LIBRARIES = [
  {
    ItemId: "music-library-id",
    Name: "Music",
    CollectionType: "music",
  },
];

function jellyfinResponse(input: string | URL | Request): Response {
  const request = input instanceof Request ? input : null;
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname === "/System/Info") {
    return Response.json({
      ServerName: "Living Room Jellyfin",
      ProductName: "Jellyfin Server",
      Id: "server-id",
      Version: "10.10.0",
    });
  }
  if (url.pathname === "/Library/VirtualFolders") {
    return Response.json([
      {
        ItemId: "audio-library-id",
        Name: "Audiobooks",
        CollectionType: "books",
      },
      {
        ItemId: "music-library-id",
        Name: "Music",
        CollectionType: "music",
      },
    ]);
  }
  if (url.pathname === "/Items") {
    return Response.json({
      Items: [
        {
          Id: AUDIO_ID,
          Name: "Night Drive",
          Etag: "track-v1",
          Container: "mp3",
          RunTimeTicks: 123_400_000,
          IndexNumber: 2,
          ParentIndexNumber: 1,
          DateCreated: "2025-01-02T03:04:05.000Z",
          Artists: ["Artist One", "Artist Two"],
          Album: "Night Album",
          AlbumId: ALBUM_ID,
          AlbumArtists: [{ Name: "Album Artist" }],
          AlbumPrimaryImageTag: "cover-v1",
          Genres: ["Electronic", "Synthwave"],
          MediaSources: [{ Container: "mp3", Size: AUDIO.length }],
        },
        {
          Id: "unsupported",
          Name: "Windows Media",
          Container: "wma",
          MediaSources: [{ Container: "wma", Size: 20 }],
        },
      ],
      TotalRecordCount: 2,
      StartIndex: 0,
    });
  }
  if (url.pathname === `/Items/${ALBUM_ID}/Images/Primary`) {
    return new Response(JPEG, {
      headers: {
        "content-type": "image/jpeg",
        "content-length": String(JPEG.length),
      },
    });
  }
  if (url.pathname === `/Audio/${AUDIO_ID}/stream`) {
    const range = request?.headers.get("range");
    if (range === "bytes=0-7") {
      return new Response(AUDIO.subarray(0, 8), {
        status: 206,
        headers: {
          "accept-ranges": "bytes",
          "content-type": "audio/mpeg",
          "content-length": "8",
          "content-range": `bytes 0-7/${AUDIO.length}`,
        },
      });
    }
    return new Response(AUDIO, {
      headers: {
        "accept-ranges": "bytes",
        "content-type": "audio/mpeg",
        "content-length": String(AUDIO.length),
      },
    });
  }
  return new Response("not found", { status: 404 });
}

test("targeted Jellyfin imports query only the completed release paths", async () => {
  const requestedUrls: URL[] = [];
  const context = await createTestContext();
  try {
    const source = await context.database.orm.public.LibrarySource.create({
      kind: "jellyfin",
      name: "Audio",
      configuration: JSON.stringify({
        url: "http://jellyfin.local:8096",
        libraryId: "music-library-id",
      }),
      credentialCiphertext: "unused-in-this-test",
      position: 1,
    });
    const integration = createJellyfinIntegration({
      targetRetryAttempts: 0,
      fetch: async (input, init) => {
        const request =
          input instanceof Request
            ? input
            : new Request(String(input), init as RequestInit);
        const url = new URL(request.url);
        requestedUrls.push(url);
        return Response.json({
          Items: [
            {
              Id: AUDIO_ID,
              Name: "Matching track",
              Path: "/srv/music/Release/01 Matching.flac",
              Etag: "target-v1",
              Container: "flac",
              DateCreated: "2026-11-26T13:00:00.000Z",
              Artists: ["Target Artist"],
              Album: "Release",
              AlbumId: ALBUM_ID,
              MediaSources: [{ Container: "flac", Size: 10 }],
            },
            {
              Id: "unrelated-track",
              Name: "Unrelated track",
              Path: "/srv/music/Other/02 Unrelated.flac",
              Etag: "other-v1",
              Container: "flac",
              DateCreated: "2026-11-26T13:00:00.000Z",
              Artists: ["Other Artist"],
              Album: "Other",
              AlbumId: "other-album",
              MediaSources: [{ Container: "flac", Size: 10 }],
            },
          ],
          TotalRecordCount: 2,
        });
      },
    });
    const sourceHandle = {
      id: source.id,
      kind: "jellyfin" as const,
      name: source.name,
      configuration: {
        url: "http://jellyfin.local:8096",
        libraryId: "music-library-id",
      },
      credentials: { apiKey: API_KEY },
    };
    const connectorService = {
      registry: { has: (kind: string) => kind === "jellyfin" },
      definition: () => integration,
      sourceHandle: () => sourceHandle,
    };
    const progress: Array<{ completed: number; total: number | null }> = [];
    const fakeTasks = {
      updateProgress: async (
        _taskId: string,
        completed: number,
        total: number | null,
      ) => {
        progress.push({ completed, total });
      },
      enqueue: async () => ({ id: "child-task" }),
    };
    const scanner = new LibraryScanner(
      context.database,
      connectorService as never,
    );
    const createdAt = new Date("2026-11-26T12:59:00.000Z");
    await scanner.runTask(
      {
        id: "targeted-release-task",
        kind: "release_import",
        connectorId: source.id,
        connectorName: "Audio",
        createdAt,
        payload: JSON.stringify({
          kind: "release-import",
          indexerId: "indexer",
          releaseId: "release",
          sourceId: source.id,
          paths: ["Release\\01 Matching.flac"],
        }),
      } as never,
      fakeTasks as never,
      new AbortController().signal,
    );

    assert.equal(requestedUrls.length, 1);
    assert.equal(requestedUrls[0]?.pathname, "/Items");
    assert.equal(
      requestedUrls[0]?.searchParams.get("minDateLastSaved"),
      createdAt.toISOString(),
    );
    assert.ok(
      requestedUrls[0]?.searchParams.get("fields")?.split(",").includes("Path"),
    );
    assert.deepEqual(progress.at(-1), { completed: 1, total: 1 });
    const copies = await context.database.orm.public.MediaCopy.where({
      librarySourceId: source.id,
    }).all();
    assert.equal(copies.length, 1);
    assert.equal(copies[0]?.externalId, AUDIO_ID);
  } finally {
    await context.close();
  }
});

test("Jellyfin library discovery creates one auto-detected source per selected library", async () => {
  const requestedUrls: string[] = [];
  const jellyfinFetch: typeof fetch = async (input, init) => {
    const request =
      input instanceof Request
        ? input
        : new Request(String(input), init as RequestInit);
    requestedUrls.push(request.url);
    return jellyfinResponse(request);
  };
  const context = await createTestContext({ jellyfinFetch });
  try {
    const discovery = await context.app.inject({
      method: "POST",
      url: "/api/admin/source-integrations/jellyfin/discover",
      headers: context.authorization,
      payload: {
        configuration: {
          url: "http://jellyfin.local:8096",
        },
        credentials: {
          apiKey: API_KEY,
        },
      },
    });
    assert.equal(discovery.statusCode, 200, discovery.body);
    assert.equal(
      discovery.json<{ items: Array<{ label: string }> }>().items[0]?.label,
      "Audiobooks",
    );

    const create = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "http://jellyfin.local:8096",
        apiKey: API_KEY,
        libraryId: "audio-library-id",
        collectionType: "books",
      },
    });
    assert.equal(create.statusCode, 201, create.body);
    const source = create.json<{
      id: string;
      configuration: Record<string, string> | null;
      task: TaskResponse;
    }>();
    assert.equal(source.configuration?.libraryCollectionType, "books");
    assert.equal(source.configuration?.libraryId, "audio-library-id");
    await waitForScan(context, source.task.id);

    assert.ok(
      requestedUrls.some(
        (url) =>
          new URL(url).pathname === "/Items" &&
          new URL(url).searchParams.get("parentId") === "audio-library-id",
      ),
    );
    const coverRequest = requestedUrls
      .map((url) => new URL(url))
      .find((url) => url.pathname === `/Items/${ALBUM_ID}/Images/Primary`);
    assert.ok(coverRequest);
    assert.equal(coverRequest.searchParams.get("maxWidth"), "400");
    assert.equal(coverRequest.searchParams.get("maxHeight"), "400");
    assert.equal(coverRequest.searchParams.get("quality"), "75");
    const books = await context.app.inject({
      method: "GET",
      url: "/api/audiobooks",
      headers: context.authorization,
    });
    assert.equal(
      books.json<{ items: Array<{ title: string }> }>().items[0]?.title,
      "Night Album",
    );
  } finally {
    await context.close();
  }
});

test("Jellyfin auto-detects audiobooks, podcasts, and music within one library", async () => {
  const requestedUrls: string[] = [];
  const context = await createTestContext({
    jellyfinFetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      requestedUrls.push(url.toString());
      if (url.pathname.endsWith("/System/Info")) {
        return Response.json({ ServerName: "Mixed Jellyfin" });
      }
      if (url.pathname.endsWith("/Library/VirtualFolders")) {
        return Response.json(LIBRARIES);
      }
      if (url.pathname.endsWith("/Items")) {
        return Response.json({
          Items: [
            {
              Id: "audio-book",
              Type: "AudioBook",
              Name: "Chapter One",
              Container: "m4b",
              Album: "Mixed Book",
              AlbumId: "mixed-book-album",
              Artists: ["Book Author"],
              MediaSources: [{ Container: "m4b", Size: 10 }],
            },
            {
              Id: "podcast-episode",
              Type: "Audio",
              Name: "Episode One",
              Container: "mp3",
              Album: "Mixed Show",
              AlbumId: "mixed-show-album",
              Artists: ["Show Publisher"],
              Tags: ["Podcast"],
              MediaSources: [{ Container: "mp3", Size: 10 }],
            },
            {
              Id: "music-track",
              Type: "Audio",
              Name: "Song One",
              Container: "mp3",
              Album: "Mixed Music",
              AlbumId: "mixed-music-album",
              Artists: ["Music Artist"],
              MediaSources: [{ Container: "mp3", Size: 10 }],
            },
          ],
          TotalRecordCount: 3,
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  try {
    const created = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "http://jellyfin.example.test",
        apiKey: API_KEY,
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    const source = created.json<{ task: TaskResponse }>();
    await waitForScan(context, source.task.id);

    const tracks = await context.database.orm.public.Media.all();
    const byTitle = new Map(tracks.map((track) => [track.title, track]));
    assert.equal(byTitle.get("Chapter One")?.mediaType, "audiobook");
    assert.equal(byTitle.get("Chapter One")?.mediaTypeOrigin, "source");
    assert.equal(byTitle.get("Episode One")?.mediaType, "podcast");
    assert.equal(byTitle.get("Episode One")?.mediaTypeOrigin, "source");
    assert.equal(byTitle.get("Song One")?.mediaType, "music");
    assert.equal(byTitle.get("Song One")?.mediaTypeOrigin, "fallback");

    const itemsRequest = requestedUrls.find(
      (value) => new URL(value).pathname === "/Items",
    );
    assert.ok(itemsRequest);
    const itemsUrl = new URL(itemsRequest);
    assert.equal(
      itemsUrl.searchParams.get("includeItemTypes"),
      "Audio,AudioBook",
    );
    assert.match(itemsUrl.searchParams.get("fields") ?? "", /Tags/);
    assert.match(itemsUrl.searchParams.get("fields") ?? "", /ProviderIds/);
  } finally {
    await context.close();
  }
});

test("Jellyfin publishes imported tracks before the scan completes", async () => {
  let releaseSecondPage!: () => void;
  let secondPageStarted = false;
  let secondPageStartedAt = 0;
  const secondPageReady = new Promise<void>((resolve) => {
    releaseSecondPage = resolve;
  });
  const items = Array.from({ length: 550 }, (_, index) => ({
    Id: `batched-track-${index}`,
    Name: `Batched track ${index}`,
    Etag: `batched-track-${index}-v1`,
    Container: "mp3",
    RunTimeTicks: 10_000_000,
    Artists: [`Batched artist ${index}`],
    Album: `Batched album ${index}`,
    AlbumId: `batched-album-${index}`,
    MediaSources: [{ Container: "mp3", Size: 10 }],
  }));
  const requestedLimits: number[] = [];
  const requestedStarts: number[] = [];
  const context = await createTestContext({
    jellyfinFetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/System/Info") {
        return Response.json({ ServerName: "Batched Jellyfin" });
      }
      if (url.pathname === "/Library/VirtualFolders") {
        return Response.json(LIBRARIES);
      }
      if (url.pathname === "/Items") {
        const startIndex = Number(url.searchParams.get("startIndex"));
        const limit = Number(url.searchParams.get("limit"));
        requestedLimits.push(limit);
        requestedStarts.push(startIndex);
        if (startIndex === 500) {
          secondPageStarted = true;
          secondPageStartedAt = Date.now();
          await secondPageReady;
        }
        return Response.json({
          Items: items.slice(startIndex, startIndex + limit),
          TotalRecordCount: items.length,
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  try {
    const created = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "http://batched-jellyfin.example.test",
        apiKey: API_KEY,
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    const scanTask = created.json<{ task: TaskResponse }>().task;
    const waitStarted = Date.now();
    while (!secondPageStarted && Date.now() - waitStarted < 60_000) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!secondPageStarted) {
      const taskResponse = await context.app.inject({
        method: "GET",
        url: `/api/tasks/${scanTask.id}`,
        headers: context.authorization,
      });
      const [{ count: trackCount }, { count: catalogCount }] =
        await Promise.all([
          context.database.orm.public.Media.aggregate((aggregate) => ({
            count: aggregate.count(),
          })),
          context.database.orm.public.CatalogMedia.aggregate((aggregate) => ({
            count: aggregate.count(),
          })),
        ]);
      assert.fail(
        `Jellyfin did not request its second page: ${JSON.stringify({
          task: taskResponse.json(),
          trackCount,
          catalogCount,
          requestedStarts,
          secondPageStarted,
        })}`,
      );
    }
    assert.ok(
      secondPageStartedAt - waitStarted < 60_000,
      `Jellyfin took ${secondPageStartedAt - waitStarted} ms to publish the first page`,
    );

    const partial = await context.app.inject({
      method: "GET",
      url: "/api/media?limit=100",
      headers: context.authorization,
    });
    assert.equal(partial.statusCode, 200, partial.body);
    const partialTracks = partial.json<{
      items: Array<{
        title: string;
        artist: string;
        album: string | null;
        sourceKind: string | null;
      }>;
      totalCount: number;
    }>();
    assert.equal(partialTracks.totalCount, 500);
    assert.equal(partialTracks.items.length, 100);
    assert.ok(
      partialTracks.items.every(
        (track) =>
          track.title.startsWith("Batched track ") &&
          track.artist.startsWith("Batched artist ") &&
          track.album?.startsWith("Batched album ") &&
          track.sourceKind === "jellyfin",
      ),
    );
    const partialAlbums = (
      await context.app.inject({
        method: "GET",
        url: "/api/albums?limit=100",
        headers: context.authorization,
      })
    ).json<{
      items: Array<{ id: string; title: string; trackCount: number }>;
      totalCount: number;
    }>();
    assert.equal(partialAlbums.totalCount, 500);
    assert.equal(partialAlbums.items.length, 100);
    assert.ok(
      partialAlbums.items.every(
        (album) =>
          album.title.startsWith("Batched album ") && album.trackCount === 1,
      ),
    );
    const partialArtists = (
      await context.app.inject({
        method: "GET",
        url: "/api/artists?limit=100",
        headers: context.authorization,
      })
    ).json<{ items: unknown[]; totalCount: number }>();
    assert.equal(partialArtists.totalCount, 500);
    assert.equal(partialArtists.items.length, 100);
    const pendingAfterFirstPage = await context.database.orm.public.Media.where(
      {
        catalogProjectionPending: 1,
      },
    ).all();
    assert.equal(pendingAfterFirstPage.length, 0);
    const copiesAfterFirstPage =
      await context.database.orm.public.MediaCopy.all();
    assert.equal(copiesAfterFirstPage.length, 500);
    assert.ok(
      copiesAfterFirstPage.every((copy) => copy.lastSeenScanId === scanTask.id),
    );
    const running = await context.app.inject({
      method: "GET",
      url: `/api/tasks/${scanTask.id}`,
      headers: context.authorization,
    });
    assert.equal(running.json<TaskResponse>().status, "running");

    releaseSecondPage();
    const result = await waitForScan(context, scanTask.id);
    assert.equal(result.status, "completed", JSON.stringify(result));
    assert.equal(result.createdCount, items.length);
    assert.equal(result.catalogStatus, "skipped", JSON.stringify(result));
    assert.ok(requestedLimits.length >= 2);
    assert.ok(requestedLimits.every((limit) => limit === 500));
    assert.deepEqual(requestedStarts, [0, 500]);
    const timingValue = (key: string) =>
      Number(
        (result.scan as TaskResponse).details.find(
          (detail) => detail.key === key,
        )?.value ?? "0",
      );
    assert.ok(timingValue("scan.discoveryMs") > 0);
    assert.ok(timingValue("scan.databaseMs") > 0);
    assert.ok(timingValue("scan.catalogMs") > 0);
    assert.ok(timingValue("scan.artworkMs") >= 0);
    assert.equal(
      (
        await context.database.orm.public.Media.where({
          catalogProjectionPending: 1,
        }).all()
      ).length,
      0,
    );
  } finally {
    releaseSecondPage();
    await context.close();
  }
});

test("Jellyfin sources validate, import audio only, encrypt credentials, proxy playback, and remove cleanly", async () => {
  const authorizationHeaders: string[] = [];
  const requestedUrls: string[] = [];
  const jellyfinFetch: typeof fetch = async (input, init) => {
    const request =
      input instanceof Request
        ? input
        : new Request(String(input), init as RequestInit);
    requestedUrls.push(request.url);
    authorizationHeaders.push(request.headers.get("authorization") ?? "");
    return jellyfinResponse(request);
  };
  const context = await createTestContext({ jellyfinFetch });
  try {
    const create = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "http://jellyfin.local:8096",
        apiKey: API_KEY,
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(create.statusCode, 201, create.body);
    const source = create.json<{
      id: string;
      name: string;
      configuration: Record<string, string> | null;
      fileCount: number;
      lastSyncedAt: string | null;
      credentialCiphertext?: unknown;
      task: TaskResponse;
    }>();
    assert.equal(source.name, "Music");
    assert.equal(source.configuration?.url, "http://jellyfin.local:8096/");
    assert.equal(source.fileCount, 0);
    assert.equal(source.lastSyncedAt, null);
    assert.equal(source.task.kind, "library_scan");
    assert.equal(source.task.status, "queued");
    assert.equal("credentialCiphertext" in source, false);
    assert.equal(create.body.includes(API_KEY), false);

    const stored = await context.database.orm.public.LibrarySource.firstOrThrow(
      {
        id: source.id,
      },
    );
    assert.ok(stored.credentialCiphertext);
    assert.notEqual(stored.credentialCiphertext, API_KEY);
    assert.equal(stored.credentialCiphertext.includes(API_KEY), false);

    const scan = await waitForScan(context, source.task.id);
    assert.equal(scan.status, "completed");
    assert.equal(scan.createdCount, 1);
    assert.equal(scan.errorCount, 1);
    assert.equal(scan.unavailableCount, 0);

    const sources = await context.app.inject({
      method: "GET",
      url: "/api/admin/library-sources",
      headers: context.authorization,
    });
    const listedSource = sources
      .json<{
        items: Array<{
          id: string;
          fileCount: number;
          lastSyncedAt: string | null;
        }>;
      }>()
      .items.find((item) => item.id === source.id);
    assert.equal(listedSource?.fileCount, 1);
    assert.ok(listedSource?.lastSyncedAt);

    const tracks = await context.app.inject({
      method: "GET",
      url: "/api/media",
      headers: context.authorization,
    });
    assert.equal(tracks.statusCode, 200);
    const track = tracks.json<{
      items: Array<{
        id: string;
        title: string;
        artist: string;
        album: string;
        discNumber: number | null;
        trackNumber: number | null;
        durationMs: number | null;
        coverUrl: string | null;
        mimeType: string;
        genres: string[];
      }>;
    }>().items[0];
    assert.ok(track);
    assert.equal(track.title, "Night Drive");
    assert.equal(track.artist, "Artist One, Artist Two");
    assert.equal(track.album, "Night Album");
    assert.equal(track.discNumber, 1);
    assert.equal(track.trackNumber, 2);
    assert.equal(track.durationMs, 12_340);
    assert.equal(track.mimeType, "audio/mpeg");
    assert.deepEqual(track.genres, ["Electronic", "Synthwave"]);
    assert.ok(track.coverUrl);
    assert.ok(
      requestedUrls.some((url) => {
        const fields = new URL(url).searchParams.get("fields") ?? "";
        return fields.includes("MediaSources") && fields.includes("Genres");
      }),
      "Jellyfin requests genre fields",
    );

    const playbackToken = await context.app.inject({
      method: "POST",
      url: `/api/media/${track.id}/playback-token`,
      headers: context.authorization,
    });
    const token = playbackToken.json<{ token: string }>().token;
    const playback = await context.app.inject({
      method: "GET",
      url: `/api/media/${track.id}/audio?playbackToken=${token}`,
      headers: { range: "bytes=0-7" },
    });
    assert.equal(playback.statusCode, 206);
    assert.equal(
      playback.headers["content-range"],
      `bytes 0-7/${AUDIO.length}`,
    );
    assert.equal(playback.headers["content-type"], "audio/mpeg");
    assert.deepEqual(playback.rawPayload, AUDIO.subarray(0, 8));
    const head = await context.app.inject({
      method: "HEAD",
      url: `/api/media/${track.id}/audio?playbackToken=${token}`,
      headers: { range: "bytes=0-7" },
    });
    assert.equal(head.statusCode, 206);
    assert.equal(head.rawPayload.length, 0);
    assert.ok(
      authorizationHeaders.every((header) =>
        header.includes(`Token="${API_KEY}"`),
      ),
    );
    assert.ok(
      requestedUrls.some((url) => {
        const parsed = new URL(url);
        return (
          parsed.pathname === `/Audio/${AUDIO_ID}/stream` &&
          parsed.searchParams.get("static") === "true" &&
          parsed.searchParams.get("container") === "mp3"
        );
      }),
    );
    assert.ok(requestedUrls.every((url) => !url.includes(API_KEY)));
    assert.equal(playback.body.includes(API_KEY), false);

    const removed = await context.app.inject({
      method: "DELETE",
      url: `/api/admin/library-sources/${source.id}`,
      headers: context.authorization,
    });
    assert.equal(removed.statusCode, 200);
    const retained = await context.database.orm.public.Media.where({
      id: track.id,
    }).first();
    const retainedCopy = await context.database.orm.public.MediaCopy.first({
      mediaId: track.id,
    });
    assert.equal(retained?.available, 0);
    assert.equal(retainedCopy?.librarySourceId, source.id);
    assert.equal(retainedCopy?.available, 0);
  } finally {
    await context.close();
  }
});

test("Jellyfin source validation rejects invalid keys without persisting a source", async () => {
  const context = await createTestContext({
    jellyfinFetch: async () => new Response("unauthorized", { status: 401 }),
  });
  try {
    const response = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "https://media.example.test/jellyfin",
        apiKey: "bad-key",
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(response.statusCode, 400);
    assert.equal(response.json().error.code, "invalid_source");
    assert.equal(
      response.json().error.messageDescriptor.key,
      "settings.sources.jellyfin.error.invalidCredentials",
    );
    assert.equal(
      (
        await context.database.orm.public.LibrarySource.where({
          kind: "jellyfin",
        }).all()
      ).length,
      0,
    );
  } finally {
    await context.close();
  }
});

test("multiple Jellyfin instances are supported while normalized duplicate URLs are rejected", async () => {
  const requested: string[] = [];
  const context = await createTestContext({
    jellyfinFetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      requested.push(url.toString());
      if (url.pathname.endsWith("/System/Info")) {
        return Response.json({ ServerName: url.host + url.pathname });
      }
      if (url.pathname.endsWith("/Items")) {
        return Response.json({ Items: [], TotalRecordCount: 0 });
      }
      if (url.pathname.endsWith("/Library/VirtualFolders")) {
        return Response.json(LIBRARIES);
      }
      return new Response("not found", { status: 404 });
    },
  });
  try {
    const first = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "https://media.example.test/jellyfin",
        apiKey: "first-key",
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(first.statusCode, 201, first.body);
    const firstTask = first.json<{ task: TaskResponse }>().task;
    await waitForScan(context, firstTask.id);

    const duplicate = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "https://media.example.test/jellyfin/",
        apiKey: "different-key",
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(duplicate.statusCode, 400);
    assert.equal(
      duplicate.json().error.messageDescriptor.key,
      "api.message.sourceIntegrationDuplicate",
    );

    const second = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "https://media.example.test/other",
        apiKey: "second-key",
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(second.statusCode, 201, second.body);
    const secondTask = second.json<{ task: TaskResponse }>().task;
    await waitForScan(context, secondTask.id);

    assert.ok(
      requested.some((url) =>
        url.startsWith("https://media.example.test/jellyfin/System/Info"),
      ),
    );
    assert.ok(
      requested.some((url) =>
        url.startsWith("https://media.example.test/other/System/Info"),
      ),
    );
    assert.equal(
      (
        await context.database.orm.public.LibrarySource.where({
          kind: "jellyfin",
        }).all()
      ).length,
      2,
    );
  } finally {
    await context.close();
  }
});

test("Jellyfin rescans use item versions and mark remotely deleted audio unavailable", async () => {
  let revision = 1;
  let includeSecond = true;
  const item = (id: string, title: string, etag: string) => ({
    Id: id,
    Name: title,
    Etag: etag,
    Container: "mp3",
    RunTimeTicks: 10_000_000,
    Artists: ["Version Artist"],
    Album: "Version Album",
    AlbumArtists: [{ Name: "Version Artist" }],
    MediaSources: [{ Container: "mp3", Size: 10 }],
  });
  const context = await createTestContext({
    jellyfinFetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname.endsWith("/System/Info")) {
        return Response.json({ ServerName: "Versioned Jellyfin" });
      }
      if (url.pathname.endsWith("/Items")) {
        const items = [
          item(
            "33333333-3333-3333-3333-333333333333",
            revision === 1 ? "First Version" : "Second Version",
            `v${revision}`,
          ),
          ...(includeSecond
            ? [item("44444444-4444-4444-4444-444444444444", "Going Away", "v1")]
            : []),
        ];
        return Response.json({
          Items: items,
          TotalRecordCount: items.length,
        });
      }
      if (url.pathname.endsWith("/Library/VirtualFolders")) {
        return Response.json(LIBRARIES);
      }
      return new Response("not found", { status: 404 });
    },
  });
  try {
    const created = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "http://jellyfin.example.test",
        apiKey: API_KEY,
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    const source = created.json<{ id: string; task: TaskResponse }>();
    const firstScan = await waitForScan(context, source.task.id);
    assert.equal(firstScan.createdCount, 2);
    const firstAlbum =
      await context.database.orm.public.CatalogAlbum.firstOrThrow({
        title: "Version Album",
      });
    assert.equal(firstAlbum.trackCount, 2);
    const firstArtist =
      await context.database.orm.public.CatalogArtist.firstOrThrow({
        name: "Version Artist",
      });
    assert.equal(firstArtist.trackCount, 2);

    const unchangedScanResponse = await context.app.inject({
      method: "POST",
      url: `/api/admin/library-sources/${source.id}/scans`,
      headers: context.authorization,
    });
    assert.equal(unchangedScanResponse.statusCode, 202);
    const unchangedScan = await waitForScan(
      context,
      unchangedScanResponse.json<{ id: string }>().id,
    );
    assert.equal(unchangedScan.unchangedCount, 2);
    assert.equal(unchangedScan.updatedCount, 0);

    revision = 2;
    includeSecond = false;
    const changedScanResponse = await context.app.inject({
      method: "POST",
      url: `/api/admin/library-sources/${source.id}/scans`,
      headers: context.authorization,
    });
    assert.equal(changedScanResponse.statusCode, 202);
    const changedScan = await waitForScan(
      context,
      changedScanResponse.json<{ id: string }>().id,
    );
    assert.equal(changedScan.updatedCount, 1);
    assert.equal(
      (
        await context.database.orm.public.CatalogAlbum.firstOrThrow({
          id: firstAlbum.id,
        })
      ).trackCount,
      1,
    );
    assert.equal(
      (
        await context.database.orm.public.CatalogArtist.firstOrThrow({
          id: firstArtist.id,
        })
      ).trackCount,
      1,
    );
    const sourceCopies = await context.database.orm.public.MediaCopy.where({
      librarySourceId: source.id,
    }).all();
    const tracksBeforeReconciliation =
      await context.database.orm.public.Media.where((media) =>
        media.id.in(sourceCopies.map((copy) => copy.mediaId)),
      ).all();
    assert.equal(
      changedScan.unavailableCount,
      1,
      JSON.stringify({
        scan: changedScan,
        tracks: tracksBeforeReconciliation.map((track) => {
          const copy = sourceCopies.find((item) => item.mediaId === track.id);
          return {
            externalId: copy?.externalId,
            available: track.available,
            lastSeenScanId: copy?.lastSeenScanId,
          };
        }),
        changedScanId: changedScanResponse.json<{ id: string }>().id,
      }),
    );

    const changedCopy =
      await context.database.orm.public.MediaCopy.firstOrThrow({
        externalId: "33333333-3333-3333-3333-333333333333",
      });
    const changed = await context.database.orm.public.Media.firstOrThrow({
      id: changedCopy.mediaId,
    });
    assert.equal(changed.title, "Second Version");
    assert.equal(changed.available, 1);
    const removedCopy =
      await context.database.orm.public.MediaCopy.firstOrThrow({
        externalId: "44444444-4444-4444-4444-444444444444",
      });
    const removed = await context.database.orm.public.Media.firstOrThrow({
      id: removedCopy.mediaId,
    });
    assert.equal(removed.available, 0);
  } finally {
    await context.close();
  }
});

test("a failed Jellyfin scan writes an error to the administrator log", async () => {
  const context = await createTestContext({
    jellyfinFetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname.endsWith("/System/Info")) {
        return Response.json({ ServerName: "Logging Jellyfin" });
      }
      if (url.pathname.endsWith("/Items")) {
        return new Response("library unavailable", { status: 503 });
      }
      if (url.pathname.endsWith("/Library/VirtualFolders")) {
        return Response.json(LIBRARIES);
      }
      return new Response("not found", { status: 404 });
    },
  });
  try {
    const created = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "http://jellyfin-logging.example.test",
        apiKey: API_KEY,
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    const task = created.json<{ task: TaskResponse }>().task;
    const failed = await waitForScan(context, task.id);
    assert.equal(failed.status, "failed");

    const logs = await context.app.inject({
      method: "GET",
      url: "/api/admin/logs",
      headers: context.authorization,
    });
    assert.equal(logs.statusCode, 200);
    const entries = logs.json<{
      items: Array<{ level: string; message: string }>;
    }>().items;
    assert.ok(
      entries.some(
        (entry) =>
          entry.level === "error" &&
          entry.message.includes(
            "Task failed: Music scan. Jellyfin could not list its audio library.",
          ),
      ),
    );
  } finally {
    await context.close();
  }
});

test("Jellyfin eager artwork fetches use bounded concurrency", async () => {
  let activeCovers = 0;
  let maximumActiveCovers = 0;
  const items = Array.from({ length: 12 }, (_, index) => ({
    Id: `track-${index}`,
    Name: `Track ${index}`,
    Etag: `track-${index}-v1`,
    Container: "mp3",
    Album: `Album ${index}`,
    AlbumId: `album-${index}`,
    AlbumPrimaryImageTag: `cover-${index}`,
    Artists: [`Artist ${index}`],
    MediaSources: [{ Container: "mp3", Size: 10 }],
  }));
  const context = await createTestContext({
    jellyfinFetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/System/Info") {
        return Response.json({ ServerName: "Concurrent Jellyfin" });
      }
      if (url.pathname === "/Library/VirtualFolders") {
        return Response.json(LIBRARIES);
      }
      if (url.pathname === "/Items") {
        return Response.json({
          Items: items,
          TotalRecordCount: items.length,
        });
      }
      if (/^\/Items\/album-\d+\/Images\/Primary$/u.test(url.pathname)) {
        activeCovers += 1;
        maximumActiveCovers = Math.max(maximumActiveCovers, activeCovers);
        await new Promise((resolve) => setTimeout(resolve, 20));
        activeCovers -= 1;
        return new Response(JPEG, {
          headers: {
            "content-type": "image/jpeg",
            "content-length": String(JPEG.length),
          },
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  try {
    const created = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "http://concurrent-jellyfin.example.test",
        apiKey: API_KEY,
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    const source = created.json<{ id: string; task: TaskResponse }>();
    const completed = await waitForScan(context, source.task.id);
    assert.equal(completed.status, "completed");
    assert.equal(completed.createdCount, items.length);
    assert.ok(
      maximumActiveCovers > 1,
      "Jellyfin artwork requests should overlap",
    );
    assert.ok(
      maximumActiveCovers <= 6,
      "Jellyfin artwork concurrency should remain bounded",
    );
    assert.equal(
      await context.database.orm.public.ArtworkJob.first({
        librarySourceId: source.id,
      }),
      null,
    );
  } finally {
    await context.close();
  }
});

test("failed Jellyfin artwork remains pending and retries after a rescan", async () => {
  let failCover = true;
  let coverRequests = 0;
  const context = await createTestContext({
    jellyfinFetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/System/Info") {
        return Response.json({ ServerName: "Retry Jellyfin" });
      }
      if (url.pathname === "/Library/VirtualFolders") {
        return Response.json(LIBRARIES);
      }
      if (url.pathname === "/Items") {
        return Response.json({
          Items: [
            {
              Id: "retry-track",
              Name: "Retry Track",
              Etag: "retry-track-v1",
              Container: "mp3",
              Album: "Retry Album",
              AlbumId: "retry-album",
              AlbumPrimaryImageTag: "retry-cover",
              Artists: ["Retry Artist"],
              MediaSources: [{ Container: "mp3", Size: 10 }],
            },
          ],
          TotalRecordCount: 1,
        });
      }
      if (url.pathname === "/Items/retry-album/Images/Primary") {
        coverRequests += 1;
        if (failCover) {
          return new Response("unavailable", { status: 503 });
        }
        return new Response(JPEG, {
          headers: {
            "content-type": "image/jpeg",
            "content-length": String(JPEG.length),
          },
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  try {
    const created = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "http://retry-jellyfin.example.test",
        apiKey: API_KEY,
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    const source = created.json<{ id: string; task: TaskResponse }>();
    const first = await waitForScan(context, source.task.id);
    assert.equal(first.artworkStatus, "completed");
    assert.equal(first.artworkErrorCount, 1);
    assert.equal(coverRequests, 2);
    const pending = await context.database.orm.public.ArtworkJob.firstOrThrow({
      librarySourceId: source.id,
    });
    assert.equal(pending.attemptCount, 1);
    assert.ok(pending.lastAttemptAt);

    failCover = false;
    const rescan = await context.app.inject({
      method: "POST",
      url: `/api/admin/library-sources/${source.id}/scans`,
      headers: context.authorization,
    });
    assert.equal(rescan.statusCode, 202, rescan.body);
    const second = await waitForScan(context, rescan.json<{ id: string }>().id);
    assert.equal(second.artworkStatus, "skipped");
    assert.equal(second.artworkErrorCount, 0);
    assert.equal(second.artworkRetrievedCount, 0);
    assert.equal(coverRequests, 3);
    assert.equal(
      await context.database.orm.public.ArtworkJob.first({
        librarySourceId: source.id,
      }),
      null,
    );
    const copy = await context.database.orm.public.MediaCopy.firstOrThrow({
      librarySourceId: source.id,
    });
    const track = await context.database.orm.public.Media.firstOrThrow({
      id: copy.mediaId,
    });
    assert.ok(track.coverId);
  } finally {
    await context.close();
  }
});

test("Jellyfin tracks include file artwork when they enter the catalog", async () => {
  let releaseCover!: () => void;
  let coverReleased = false;
  let coverRequests = 0;
  const coverReady = new Promise<void>((resolve) => {
    releaseCover = () => {
      if (coverReleased) return;
      coverReleased = true;
      resolve();
    };
  });
  let markCoverStarted!: () => void;
  const coverStarted = new Promise<void>((resolve) => {
    markCoverStarted = resolve;
  });
  const items = Array.from({ length: 4 }, (_, index) => ({
    Id: `deferred-track-${index}`,
    Name: `Deferred track ${index}`,
    Etag: `deferred-track-${index}-v1`,
    Container: "mp3",
    Album: "Deferred album",
    AlbumId: "deferred-album",
    AlbumPrimaryImageTag: "deferred-cover",
    Artists: ["Deferred artist"],
    MediaSources: [{ Container: "mp3", Size: 10 }],
  }));
  const context = await createTestContext({
    jellyfinFetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/System/Info") {
        return Response.json({ ServerName: "Deferred Jellyfin" });
      }
      if (url.pathname === "/Library/VirtualFolders") {
        return Response.json(LIBRARIES);
      }
      if (url.pathname === "/Items") {
        return Response.json({
          Items: items,
          TotalRecordCount: items.length,
        });
      }
      if (url.pathname === "/Items/deferred-album/Images/Primary") {
        coverRequests += 1;
        markCoverStarted();
        await coverReady;
        return new Response(JPEG, {
          headers: {
            "content-type": "image/jpeg",
            "content-length": String(JPEG.length),
          },
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  try {
    const created = await context.app.inject({
      method: "POST",
      url: "/api/admin/library-sources",
      headers: context.authorization,
      payload: {
        kind: "jellyfin",
        url: "http://deferred-jellyfin.example.test",
        apiKey: API_KEY,
        libraryId: "music-library-id",
        collectionType: "music",
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    const scanTask = created.json<{ task: TaskResponse }>().task;
    await coverStarted;
    const beforeCover = await context.app.inject({
      method: "GET",
      url: "/api/media",
      headers: context.authorization,
    });
    assert.equal(beforeCover.statusCode, 200);
    assert.equal(beforeCover.json<{ items: unknown[] }>().items.length, 0);

    releaseCover();
    const scan = await waitForTask(context, scanTask.id);
    assert.equal(scan.status, "completed");

    const tracks = await context.app.inject({
      method: "GET",
      url: "/api/media",
      headers: context.authorization,
    });
    const importedTracks = tracks.json<{
      items: Array<{ id: string; title: string; coverUrl: string | null }>;
    }>().items;
    assert.equal(importedTracks.length, items.length);
    assert.ok(importedTracks.every((track) => Boolean(track.coverUrl)));
    assert.equal(
      new Set(importedTracks.map((track) => track.coverUrl)).size,
      1,
    );
    assert.equal(coverRequests, 1);
    assert.equal(await context.database.orm.public.ArtworkJob.first(), null);
  } finally {
    releaseCover();
    await context.close();
  }
});
