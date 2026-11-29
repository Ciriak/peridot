import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import Fastify from "fastify";
import {
  createTestContext,
  createMemberSession,
  createWav,
} from "./helpers.js";
import { qbitAddAccepted } from "../src/qbittorrent.js";
import { importSettings } from "../src/download-clients.js";
import { completedAudioReleasePaths } from "../src/release-import-files.js";
import { parseReleases } from "../src/torznab.js";
import { readReleaseImportTaskPayload, readTaskPayload } from "../src/tasks.js";

test("download clients can target integration library sources", async () => {
  const context = await createTestContext();
  try {
    const source = await context.database.orm.public.LibrarySource.create({
      kind: "jellyfin",
      name: "Jellyfin downloads",
      url: "http://jellyfin.test:8096",
      configuration: "{}",
      credentialCiphertext: "jellyfin-credential",
    });
    const client = await context.database.orm.public.DownloadClient.create({
      kind: "qbittorrent",
      name: "Downloads",
      url: "http://qbit.test:8080",
      username: "",
      credentialCiphertext: "qbit-credential",
      destinationSourceId: source.id,
    });

    await assert.doesNotReject(
      importSettings(context.database, { downloadClientId: client.id }),
    );
  } finally {
    await context.close();
  }
});

test("rejects DTDs and indexer errors", () => {
  for (const xml of ["<!DOCTYPE rss><rss/>", '<error code="100"/>'])
    assert.throws(() => parseReleases(xml, new URL("http://feed.test")));
});

test("release media types follow standard and explicit categories", () => {
  const xml = `
    <rss xmlns:t="http://torznab.com/schemas/2015/feed">
      <channel>
        <item><title>Audiobook</title><link>/audiobook</link><t:attr name="category" value="3030"/></item>
        <item><title>Music</title><link>/music</link><t:attr name="category" value="3040"/></item>
        <item><title>Podcast</title><link>/podcast</link><category>Audio &gt; Podcasts</category></item>
        <item><title>Named audiobook</title><link>/named-audiobook</link><category>Books &gt; Audiobooks</category><t:attr name="category" value="7000"/></item>
        <item><title>Unknown</title><link>/unknown</link></item>
        <item><title>Movie</title><link>/movie</link><t:attr name="category" value="2000"/></item>
      </channel>
    </rss>
  `;

  assert.deepEqual(
    parseReleases(xml, new URL("http://feed.test")).map((release) => ({
      title: release.title,
      mediaType: release.mediaType,
    })),
    [
      { title: "Audiobook", mediaType: "audiobook" },
      { title: "Music", mediaType: "music" },
      { title: "Podcast", mediaType: "podcast" },
      { title: "Named audiobook", mediaType: "audiobook" },
      { title: "Unknown", mediaType: null },
    ],
  );
});

test("torznab releases retain a normalized info hash for presence checks", () => {
  const xml = `
    <rss xmlns:t="http://torznab.com/schemas/2015/feed">
      <channel>
        <item>
          <title>Hashed release</title>
          <enclosure url="/download/1" />
          <t:attr name="category" value="3040" />
          <t:attr name="infohash" value="ABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD" />
        </item>
      </channel>
    </rss>
  `;
  assert.equal(
    parseReleases(xml, new URL("https://indexer.test"))[0]?.infoHash,
    "abcdefabcdefabcdefabcdefabcdefabcdefabcd",
  );
});

test("qBittorrent add responses support legacy and current Web API formats", () => {
  assert.equal(qbitAddAccepted("Ok."), true);
  assert.equal(
    qbitAddAccepted(
      JSON.stringify({
        success_count: 1,
        failure_count: 0,
        pending_count: 0,
      }),
    ),
    true,
  );
  assert.equal(
    qbitAddAccepted(
      JSON.stringify({
        success_count: 0,
        failure_count: 0,
        pending_count: 1,
      }),
    ),
    true,
  );
  assert.equal(
    qbitAddAccepted(
      JSON.stringify({
        success_count: 0,
        failure_count: 1,
        pending_count: 0,
      }),
    ),
    false,
  );
  assert.equal(qbitAddAccepted("Fails."), false);
});

test("completed release paths include only safe audio files", () => {
  assert.deepEqual(
    completedAudioReleasePaths([
      { name: "album/song.flac", progress: 1 },
      { name: "cover.jpg", progress: 1 },
      { name: "partial.wav", progress: 0.5 },
      { name: "../outside.mp3", progress: 1 },
      { name: "C:\\outside.mp3", progress: 1 },
    ]),
    [path.join("album", "song.flac")],
  );
});

test("external search reports partial connector failures without dropping successes", async (t) => {
  const context = await createTestContext();
  t.after(() => context.close());
  t.mock.method(globalThis, "fetch", async (input: URL | RequestInfo) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.searchParams.get("t") === "caps") {
      return new Response(
        '<caps><searching><music-search available="yes" supportedParams="q"/></searching></caps>',
      );
    }
    if (url.host === "failed.test") {
      return new Response("indexer unavailable", { status: 503 });
    }
    return new Response(
      '<rss xmlns:t="http://torznab.com/schemas/2015/feed"><channel><item><title>Available release</title><guid>available</guid><enclosure url="/download/available" length="100"/><t:attr name="category" value="3040"/></item></channel></rss>',
    );
  });

  for (const host of ["working.test", "failed.test"]) {
    const response = await context.app.inject({
      method: "POST",
      url: "/api/admin/release-indexers",
      headers: context.authorization,
      payload: {
        kind: "torznab",
        name: host,
        url: `http://${host}/feed`,
      },
    });
    assert.equal(response.statusCode, 201, response.body);
  }

  const response = await context.app.inject({
    method: "GET",
    url: "/api/search/external?query=release",
    headers: context.authorization,
  });
  assert.equal(response.statusCode, 200, response.body);
  const body = response.json<{
    items: Array<{ title: string; faviconUrl: string | null }>;
    providers: Array<{ name: string; ok: boolean }>;
  }>();
  assert.deepEqual(
    body.items.map((item) => item.title),
    ["Available release"],
  );
  assert.equal(body.items[0]?.faviconUrl, "http://working.test/favicon.ico");
  assert.deepEqual(
    body.providers.map((provider) => [provider.name, provider.ok]).sort(),
    [
      ["failed.test", false],
      ["working.test", true],
    ],
  );
});

test("release indexers save while unreachable and test connections explicitly", async (t) => {
  const context = await createTestContext();
  t.after(() => context.close());
  let capabilityRequests = 0;
  t.mock.method(globalThis, "fetch", async (input: URL | RequestInfo) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    capabilityRequests += 1;
    assert.equal(url.searchParams.get("t"), "caps");
    assert.equal(url.searchParams.get("apikey"), "saved-secret");
    if (url.hostname === "offline.test") {
      throw new TypeError("indexer is unavailable");
    }
    return new Response(
      '<caps><searching><music-search available="yes" supportedParams="q,artist"/></searching><categories><category id="3000"><subcat id="3040"/></category></categories></caps>',
    );
  });

  assert.equal(
    (
      await context.app.inject({
        method: "POST",
        url: "/api/admin/release-indexers/test",
        payload: { url: "http://working.test/feed" },
      })
    ).statusCode,
    401,
  );

  const offline = await context.app.inject({
    method: "POST",
    url: "/api/admin/release-indexers",
    headers: context.authorization,
    payload: {
      name: "Offline indexer",
      url: "http://offline.test/feed",
      apiKey: "saved-secret",
    },
  });
  assert.equal(offline.statusCode, 201, offline.body);
  assert.equal(offline.json().configuration.mode, "search");
  assert.equal(offline.json().configuration.categories, "3000");
  assert.equal(capabilityRequests, 0);

  const offlineTest = await context.app.inject({
    method: "POST",
    url: "/api/admin/release-indexers/test",
    headers: context.authorization,
    payload: {
      url: "http://offline.test/feed",
      apiKey: "saved-secret",
    },
  });
  assert.equal(offlineTest.statusCode, 502, offlineTest.body);
  assert.equal(
    offlineTest.json<{ error: { code: string } }>().error.code,
    "connection_failed",
  );

  const working = await context.app.inject({
    method: "POST",
    url: "/api/admin/release-indexers",
    headers: context.authorization,
    payload: {
      name: "Working indexer",
      url: "http://working.test/feed",
      apiKey: "saved-secret",
    },
  });
  assert.equal(working.statusCode, 201, working.body);
  assert.equal(capabilityRequests, 1);

  const workingTest = await context.app.inject({
    method: "POST",
    url: "/api/admin/release-indexers/test",
    headers: context.authorization,
    payload: {
      url: "http://working.test/feed",
      apiKey: "saved-secret",
    },
  });
  assert.equal(workingTest.statusCode, 200, workingTest.body);
  assert.deepEqual(workingTest.json(), {
    mode: "music",
    categories: ["3000", "3040"],
  });

  const savedTest = await context.app.inject({
    method: "POST",
    url: "/api/admin/release-indexers/test",
    headers: context.authorization,
    payload: {
      id: working.json().id,
      url: "http://working.test/feed",
    },
  });
  assert.equal(savedTest.statusCode, 200, savedTest.body);
  assert.equal(capabilityRequests, 3);
});

test("an external release indexes only its completed audio files", async (t) => {
  const folder = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "torznab-test-")),
  );
  const upstream = Fastify();
  let tags: string[] = [];
  let adds = 0;
  let done = false;
  let addMode: "success" | "pending" | "duplicate" = "success";
  let torrentInfoRequests = 0;
  const importedRelativePath = path.join("album", "song.wav");
  upstream.get("/feed", async (req) => {
    if ((req.query as { t: string }).t === "caps")
      return '<caps><searching><music-search available="yes" supportedParams="q,artist"/></searching></caps>';
    assert.equal((req.query as { t: string }).t, "search");
    assert.equal((req.query as { cat: string }).cat, "3000");
    return '<rss xmlns:t="http://torznab.com/schemas/2015/feed"><channel><item><title>Release</title><guid>abc</guid><enclosure length="100" url="/download?secret=hidden"/><t:attr name="seeders" value="4"/><t:attr name="category" value="3040"/></item></channel></rss>';
  });
  upstream.get(
    "/movies",
    async () =>
      '<caps><searching><search available="yes" supportedParams="q"/></searching><categories><category id="2000"/></categories></caps>',
  );
  upstream.get("/mixed", async (req) => {
    if ((req.query as { t: string }).t === "caps")
      return '<caps><searching><search available="yes" supportedParams="q"/></searching><categories><category id="2000"/><category id="3000"><subcat id="3040"/></category></categories></caps>';
    assert.equal((req.query as { cat: string }).cat, "3000");
    return "<rss><channel><item><title>Film</title><category>2000</category><link>/movie</link></item></channel></rss>";
  });
  upstream.get("/api/v2/torrents/categories", async () => ({
    music: { name: "music", savePath: folder },
  }));
  upstream.get("/api/v2/torrents/tags", async () => ["lossless"]);
  upstream.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_req, body, cb) => cb(null, new URLSearchParams(String(body))),
  );
  upstream.post("/api/v2/torrents/add", async (req) => {
    if (addMode === "duplicate") {
      return new Response("Conflict", { status: 409 });
    }
    const form = req.body as URLSearchParams;
    assert.equal(form.get("savepath"), null);
    assert.equal(form.get("autoTMM"), "true");
    assert.equal(form.get("category"), "music");
    assert.ok(form.get("tags")?.split(",").includes("lossless"));
    tags = form.get("tags")!.split(",");
    adds++;
    if (addMode === "pending") {
      return new Response(
        JSON.stringify({
          success_count: 0,
          failure_count: 0,
          pending_count: 1,
        }),
        { status: 202 },
      );
    }
    return {
      success_count: 1,
      failure_count: 0,
      pending_count: 0,
    };
  });
  upstream.get("/api/v2/torrents/info", async (req) => {
    torrentInfoRequests++;
    return tags.includes((req.query as { tag: string }).tag)
      ? [
          {
            hash: "abc",
            tags: tags.join(", "),
            state: "uploading",
            save_path: folder,
            progress: done ? 1 : 0,
          },
        ]
      : [];
  });
  upstream.get("/api/v2/torrents/files", async () => [
    { name: "album/song.wav", progress: 1 },
    { name: "cover.jpg", progress: 1 },
  ]);
  upstream.post("/api/v2/torrents/removeTags", async () => {
    tags = tags.filter((t) => t !== "peridot-import");
    return "";
  });
  const url = "http://fixture.test";
  t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
    const headers = new Headers(init.headers);
    if (input.pathname.startsWith("/api/v2/")) {
      if (headers.get("authorization") === "Bearer offline-secret") {
        throw new Error("qBittorrent is offline");
      }
      assert.equal(
        headers.get("authorization"),
        input.host === "second.test"
          ? "Bearer second-secret"
          : "Bearer client-secret",
      );
      assert.equal(headers.has("cookie"), false);
      assert.notEqual(input.pathname, "/api/v2/auth/login");
    } else {
      assert.equal(headers.has("authorization"), false);
    }
    const response = await upstream.inject({
      url: input.pathname + input.search,
      method: init.method === "POST" ? "POST" : "GET",
      ...(init.body
        ? {
            payload: String(init.body),
            headers: { "content-type": "application/x-www-form-urlencoded" },
          }
        : {}),
    });
    return new Response(response.body, { status: response.statusCode });
  });
  t.after(async () => {
    await upstream.close();
    await rm(folder, { recursive: true, force: true });
  });
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  const headers = await createMemberSession(ctx);
  const folderSource = await ctx.database.orm.public.LibrarySource.create({
    kind: "path",
    path: folder,
    position: 1,
  });
  const jellyfinSource = await ctx.database.orm.public.LibrarySource.create({
    kind: "jellyfin",
    name: "Jellyfin downloads",
    url: "http://jellyfin.test:8096",
    configuration: "{}",
    credentialCiphertext: "jellyfin-credential",
    position: 2,
  });
  const clients = "/api/admin/download-clients";
  const clientInput = {
    kind: "qbittorrent",
    name: "Test downloader",
    url,
    apiKey: "client-secret",
    destinationSourceId: folderSource.id,
  };
  const unavailable = await ctx.app.inject({
    method: "POST",
    url: clients,
    headers: ctx.authorization,
    payload: {
      ...clientInput,
      name: "Offline downloader",
      apiKey: "offline-secret",
    },
  });
  assert.equal(unavailable.statusCode, 201, unavailable.body);
  const missingDestination = await ctx.app.inject({
    method: "POST",
    url: clients,
    headers: ctx.authorization,
    payload: {
      kind: "qbittorrent",
      name: "Missing destination",
      url,
      apiKey: "offline-secret",
    },
  });
  assert.equal(missingDestination.statusCode, 400, missingDestination.body);
  const testUnavailable = await ctx.app.inject({
    method: "POST",
    url: clients + "/test",
    headers: ctx.authorization,
    payload: {
      ...clientInput,
      apiKey: "offline-secret",
    },
  });
  assert.equal(testUnavailable.statusCode, 502, testUnavailable.body);
  assert.equal(
    testUnavailable.json<{ error: { code: string } }>().error.code,
    "connection_failed",
  );
  const saved = await ctx.app.inject({
    method: "POST",
    url: clients,
    headers: ctx.authorization,
    payload: clientInput,
  });
  assert.equal(saved.statusCode, 201, saved.body);
  const downloadClientId = saved.json().id;
  const jellyfinDestinationClient = await ctx.app.inject({
    method: "POST",
    url: clients,
    headers: ctx.authorization,
    payload: {
      ...clientInput,
      name: "Jellyfin downloader",
      destinationSourceId: jellyfinSource.id,
    },
  });
  assert.equal(
    jellyfinDestinationClient.statusCode,
    201,
    jellyfinDestinationClient.body,
  );
  assert.equal(
    (await ctx.app.inject({ url: clients, headers })).statusCode,
    403,
  );
  const listing = await ctx.app.inject({
    url: clients,
    headers: ctx.authorization,
  });
  assert.doesNotMatch(listing.body, /client-secret|credentialCiphertext/);
  assert.equal(listing.json()[0].destinationSourceId, folderSource.id);
  assert.equal(listing.json()[0].hasApiKey, true);
  assert.deepEqual(
    listing
      .json<Array<{ id: string; destinationSourceId: string }>>()
      .find((client) => client.id === jellyfinDestinationClient.json().id)
      ?.destinationSourceId,
    jellyfinSource.id,
  );
  for (const [method, path, address, expected] of [
    ["POST", clients, url, 400],
    ["PUT", clients + "/" + downloadClientId, url, 200],
    ["PUT", clients + "/" + downloadClientId, "http://other.test", 400],
  ] as const) {
    const response = await ctx.app.inject({
      method,
      url: path,
      headers: ctx.authorization,
      payload: {
        kind: "qbittorrent",
        name: "Renamed",
        url: address,
        destinationSourceId: folderSource.id,
      },
    });
    assert.equal(response.statusCode, expected, response.body);
  }
  const options = await ctx.app.inject({
    url: clients + "/" + downloadClientId + "/options",
    headers: ctx.authorization,
  });
  assert.deepEqual(options.json(), {
    categories: ["music"],
    tags: ["lossless"],
  });
  const secondClient = await ctx.app.inject({
    method: "POST",
    url: clients,
    headers: ctx.authorization,
    payload: {
      ...clientInput,
      name: "Second downloader",
      url: "http://second.test",
      apiKey: "second-secret",
    },
  });
  assert.equal(secondClient.statusCode, 201);
  const secondOptions = await ctx.app.inject({
    url: clients + "/" + secondClient.json().id + "/options",
    headers: ctx.authorization,
  });
  assert.equal(secondOptions.statusCode, 200);
  const input = {
    kind: "torznab",
    name: "Audio indexer",
    url: url + "/feed",
    apiKey: "test-key",
    downloadClientId,
    category: "music",
    tags: "lossless",
    categoryPath: true,
  };
  for (const host of ["one", "two"]) {
    const added = await ctx.app.inject({
      method: "POST",
      url: "/api/admin/release-indexers",
      headers: ctx.authorization,
      payload: {
        ...input,
        downloadClientId:
          host === "one" ? downloadClientId : secondClient.json().id,
        name: host,
        url: "http://" + host + ".test/feed",
      },
    });
    assert.equal(added.statusCode, 201, added.body);
    assert.doesNotMatch(added.body, /test-key/);
  }
  assert.equal(
    (
      await ctx.app.inject({
        method: "DELETE",
        url: clients + "/" + downloadClientId,
        headers: ctx.authorization,
      })
    ).statusCode,
    409,
  );
  const addFeed = (suffix: string) =>
    ctx.app.inject({
      method: "POST",
      url: "/api/admin/release-indexers",
      headers: ctx.authorization,
      payload: { kind: "torznab", url: url + suffix },
    });
  const movies = await addFeed("/movies");
  assert.equal(movies.statusCode, 201, movies.body);
  const moviesTest = await ctx.app.inject({
    method: "POST",
    url: "/api/admin/release-indexers/test",
    headers: ctx.authorization,
    payload: { url: url + "/movies" },
  });
  assert.equal(moviesTest.statusCode, 502, moviesTest.body);
  const mixed = await addFeed("/mixed");
  assert.equal(mixed.statusCode, 201, mixed.body);
  assert.equal(mixed.json().configuration.categories, "3000");
  const searchRoute = "/api/search/external";
  const denied = await ctx.app.inject({
    url: searchRoute + "?query=test",
  });
  assert.equal(denied.statusCode, 401);
  for (const sessionHeaders of [ctx.authorization, headers]) {
    const config = await ctx.app.inject({
      url: searchRoute + "/status",
      headers: sessionHeaders,
    });
    assert.deepEqual(config.json(), { enabled: true });
  }
  assert.equal(
    (
      await ctx.app.inject({
        method: "POST",
        url: "/api/release-imports",
        payload: { releaseId: "abc" },
      })
    ).statusCode,
    401,
  );
  const result = await ctx.app.inject({
    url: searchRoute + "?query=test",
    headers,
  });
  assert.equal(result.statusCode, 200);
  assert.doesNotMatch(result.body, /hidden|test-key/);
  assert.equal(result.json().items.length, 2);
  const [release, second] = result.json().items;
  assert.notEqual(release.id, second.id);
  assert.notEqual(release.sourceName, second.sourceName);
  assert.equal(release.seeders, 4);
  assert.equal(release.mediaType, "music");
  assert.equal(torrentInfoRequests, 0, "search must not inspect torrents");
  const importRoute = "/api/release-imports";
  const releaseImport = {
    indexerId: release.indexerId,
    releaseId: release.id,
  };
  const imported = await ctx.app.inject({
    method: "POST",
    url: importRoute,
    payload: releaseImport,
    headers,
  });
  assert.equal(imported.statusCode, 202);
  assert.equal(imported.json().task.kind, "release_import");
  assert.equal(imported.json().task.status, "waiting");
  assert.ok(imported.json().task.ownerUserId);
  const importTaskId = imported.json().task.id as string;
  const alreadyTagged = await ctx.app.inject({
    method: "POST",
    url: importRoute,
    payload: releaseImport,
    headers,
  });
  assert.equal(alreadyTagged.statusCode, 409);
  assert.equal(alreadyTagged.json().error.code, "release_already_added");
  assert.equal(adds, 1);
  await mkdir(path.join(folder, "album"), { recursive: true });
  await Promise.all([
    writeFile(path.join(folder, importedRelativePath), createWav()),
    writeFile(path.join(folder, "untouched.wav"), createWav()),
  ]);
  done = true;
  let id: string | undefined;
  for (let i = 0; i < 50 && !id; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const status = await ctx.app.inject({
      url: importRoute + "/" + importTaskId,
      headers,
    });
    const persistedImport = await ctx.database.orm.public.Task.first({
      id: importTaskId,
    });
    assert.equal(
      status.statusCode,
      200,
      JSON.stringify({
        body: status.body,
        task: persistedImport,
      }),
    );
    id = status.json().mediaIds[0];
  }
  assert.ok(id, "completed audio should be indexed");
  const sourceCopies = await ctx.database.orm.public.MediaCopy.where({
    librarySourceId: folderSource.id,
  }).all();
  assert.deepEqual(
    sourceCopies.map((copy) => copy.relativePath),
    [importedRelativePath],
    "files outside the completed torrent must not be scanned",
  );
  let metadataTask:
    Awaited<ReturnType<typeof ctx.database.orm.public.Task.first>> | undefined;
  for (let i = 0; i < 50 && metadataTask?.status !== "completed"; i++) {
    metadataTask = (
      await ctx.database.orm.public.Task.where({
        kind: "metadata_enrichment",
        parentTaskId: importTaskId,
      }).all()
    )[0];
    if (metadataTask?.status !== "completed") {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  assert.equal(metadataTask?.status, "completed");
  assert.deepEqual(readTaskPayload(metadataTask!), [id]);
  assert.equal(
    (await ctx.database.orm.public.Task.first({ id: importTaskId }))?.status,
    "completed",
  );
  assert.equal(
    (
      await ctx.database.orm.public.Task.where({
        kind: "catalog_projection",
        parentTaskId: importTaskId,
      }).all()
    ).length,
    0,
    "targeted imports must materialize their catalog without a fallback pass",
  );
  assert.deepEqual(
    readReleaseImportTaskPayload(
      (await ctx.database.orm.public.Task.first({ id: importTaskId }))!,
    )?.paths,
    [importedRelativePath],
  );
  const tokenResponse = await ctx.app.inject({
    method: "POST",
    url: `/api/media/${id}/playback-token`,
    headers,
  });
  assert.equal(tokenResponse.statusCode, 200);
  const playbackToken = tokenResponse.json<{ token: string }>().token;
  const audio = await ctx.app.inject({
    url:
      "/api/media/" +
      id +
      "/audio?playbackToken=" +
      encodeURIComponent(playbackToken),
  });
  assert.equal(audio.statusCode, 200, `${id} ${audio.body}`);
  const secondImport = "/api/release-imports";
  const secondImportBody = {
    indexerId: second.indexerId,
    releaseId: second.id,
  };
  tags = [];
  addMode = "pending";
  const pending = await ctx.app.inject({
    method: "POST",
    url: secondImport,
    payload: secondImportBody,
    headers,
  });
  assert.equal(pending.statusCode, 202, pending.body);
  tags = [];
  addMode = "duplicate";
  const duplicate = await ctx.app.inject({
    method: "POST",
    url: secondImport,
    payload: secondImportBody,
    headers,
  });
  assert.equal(duplicate.statusCode, 409, duplicate.body);
  assert.equal(duplicate.json().error.code, "release_already_added");
});
