import assert from "node:assert/strict";
import test from "node:test";
import type {
  LikeListResponse,
  OverviewResponse,
  PlaylistDetailResponse,
  PlaylistListResponse,
  SpotifyPlaylistImportResponse,
  SpotifyPlaylistImportResultResponse,
} from "@peridot/contracts";
import {
  createMediaFixture,
  createMemberSession,
  createTestContext,
  type TestContext,
} from "./helpers.js";

const LONG_HEADER =
  "Track URI,Track Name,Artist Name(s),Album Name,Track Duration (ms),ISRC";
const ADDED_HEADER = `${LONG_HEADER},Added At`;
const SHORT_HEADER =
  "Track URI,ISRC,Track Name,Album Name,Artist Name(s),Duration (ms)";

function spotifyId(character: string): string {
  return `spotify:track:${character.repeat(22)}`;
}

function csvUpload(
  filename: string,
  content: string | Buffer,
  boundary: string,
) {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    "utf8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return Buffer.concat([
    head,
    typeof content === "string" ? Buffer.from(content, "utf8") : content,
    tail,
  ]);
}

async function uploadCsv(
  context: TestContext,
  filename: string,
  content: string | Buffer,
  authorization: { authorization: string } | string = context.authorization,
) {
  const boundary = "----peridot-spotify-test";
  const authHeaders =
    typeof authorization === "string" ? { authorization } : authorization;
  return context.app.inject({
    method: "POST",
    url: "/api/playlist-imports/spotify",
    headers: {
      ...authHeaders,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload: csvUpload(filename, content, boundary),
  });
}

function crc32(content: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of content) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipCsvFiles(files: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const content = Buffer.from(file.content, "utf8");
    const crc = crc32(content);
    const local = Buffer.alloc(30 + name.length + content.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    content.copy(local, 30 + name.length);
    localParts.push(local);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(content.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centralParts.push(central);
    offset += local.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

async function uploadZip(
  context: TestContext,
  files: Array<{ name: string; content: string }>,
) {
  const boundary = "----peridot-spotify-zip-test";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="spotify.zip"\r\nContent-Type: application/zip\r\n\r\n`,
    "utf8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return context.app.inject({
    method: "POST",
    url: "/api/playlist-imports/spotify",
    headers: {
      ...context.authorization,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload: Buffer.concat([head, zipCsvFiles(files), tail]),
  });
}

test("Spotify CSV imports match tracks and respect playlist visibility", async () => {
  const context = await createTestContext();
  try {
    const { media: isrcMatch } = await createMediaFixture(context, {
      media: {
        title: "ISRC match",
        artist: "ISRC Artist",
        album: "First album",
        durationMs: 61_000,
      },
      copy: {
        durationMs: 61_000,
        recordingIdentityKeys: JSON.stringify(["isrc:us-abc-26-00001"]),
      },
    });
    const { media: fallbackMatch } = await createMediaFixture(context, {
      media: {
        title: "Fallback match",
        artist: "Fallback Artist",
        album: "Second album",
        durationMs: 62_000,
      },
      copy: {
        durationMs: 62_000,
        recordingIdentityKeys: "[]",
      },
    });
    await context.database.orm.public.CatalogMedia.create({
      id: fallbackMatch.id,
      mediaType: "music",
      title: "Fallback match",
      artist: "Fallback Artist",
      artistCredits: "[]",
      albumArtist: "Fallback Artist",
      albumArtistCredits: "[]",
      album: "Second album",
      normalizedTitle: "fallback match",
      normalizedArtist: "fallback artist",
      normalizedAlbum: "second album",
      durationMs: 62_000,
      available: 1,
      albumFolderKey: "",
    });
    const csv = [
      LONG_HEADER,
      `${spotifyId("A")},ISRC match,ISRC Artist,First album,61000,US-ABC-26-00001`,
      `${spotifyId("B")},Fallback match,Fallback Artist,Second album,62000,`,
      `${spotifyId("C")},Not in library,Other Artist;Second Artist,Other album,90000,`,
      `${spotifyId("A")},Duplicate,ISRC Artist,First album,61000,US-ABC-26-00001`,
    ].join("\n");

    const imported = await uploadCsv(context, "Liked_Songs.csv", csv);
    assert.equal(imported.statusCode, 200, imported.body);
    const result = imported.json<SpotifyPlaylistImportResultResponse>();
    assert.equal(result.addedPlaylistCount, 1);
    assert.equal(result.updatedPlaylistCount, 0);
    assert.equal(result.skippedTrackCount, 1);
    assert.equal(result.unmatchedTrackCount, 1);
    assert.equal(result.source.playlists[0]?.title, "Liked Songs");
    assert.equal(result.source.playlists[0]?.trackCount, 3);
    assert.equal(result.source.playlists[0]?.matchedTrackCount, 2);
    const playlistId = result.source.playlists[0]!.playlistId;

    const detail = await context.app.inject({
      method: "GET",
      url: `/api/playlists/${playlistId}`,
      headers: context.authorization,
    });
    assert.equal(detail.statusCode, 200, detail.body);
    const playlist = detail.json<PlaylistDetailResponse>();
    assert.equal(playlist.kind, "external");
    const mediaIds = new Set(
      playlist.entries.flatMap((entry) =>
        entry.media ? [entry.media.id] : [],
      ),
    );
    assert.equal(mediaIds.size, 3);
    assert.equal(mediaIds.has(isrcMatch.id), true);
    assert.equal(mediaIds.has(fallbackMatch.id), true);
    const unmatched = playlist.entries.find(
      (entry) => entry.title === "Not in library",
    );
    assert.equal(unmatched?.artist, "Other Artist, Second Artist");
    assert.deepEqual(unmatched?.artists, ["Other Artist", "Second Artist"]);
    assert.equal(unmatched?.external?.provider, "spotify");
    assert.equal(unmatched?.media?.available, false);

    const overview = await context.app.inject({
      method: "GET",
      url: "/api/overview",
      headers: context.authorization,
    });
    assert.equal(overview.statusCode, 200, overview.body);
    assert.equal(overview.json<OverviewResponse>().counts.playlists, 3);

    const hidden = await context.app.inject({
      method: "PATCH",
      url: `/api/playlist-imports/spotify/playlists/${playlistId}`,
      headers: context.authorization,
      payload: { enabled: false },
    });
    assert.equal(hidden.statusCode, 200, hidden.body);
    assert.equal(
      hidden.json<SpotifyPlaylistImportResponse>().playlists[0]?.enabled,
      false,
    );

    const listed = await context.app.inject({
      method: "GET",
      url: "/api/playlists",
      headers: context.authorization,
    });
    assert.equal(listed.statusCode, 200, listed.body);
    assert.equal(
      listed
        .json<PlaylistListResponse>()
        .items.some((item) => item.id === playlistId),
      false,
    );
    const searched = await context.app.inject({
      method: "GET",
      url: "/api/playlists?query=Liked",
      headers: context.authorization,
    });
    assert.equal(searched.statusCode, 200, searched.body);
    assert.equal(
      searched
        .json<PlaylistListResponse>()
        .items.some((item) => item.id === playlistId),
      false,
    );
    const hiddenDetail = await context.app.inject({
      method: "GET",
      url: `/api/playlists/${playlistId}`,
      headers: context.authorization,
    });
    assert.equal(hiddenDetail.statusCode, 404);
    const overviewAfter = await context.app.inject({
      method: "GET",
      url: "/api/overview",
      headers: context.authorization,
    });
    assert.equal(overviewAfter.json<OverviewResponse>().counts.playlists, 2);
  } finally {
    await context.close();
  }
});

test("Spotify playlist like sync adds current and future entries, and individual playlists can be deleted", async () => {
  const context = await createTestContext();
  try {
    await createMediaFixture(context, {
      media: {
        title: "Synced local track",
        artist: "Local Artist",
        album: "Local Album",
        durationMs: 63_000,
      },
      copy: {
        durationMs: 63_000,
        recordingIdentityKeys: JSON.stringify(["isrc:us-sync-26-00001"]),
      },
    });
    const header = ADDED_HEADER;
    const firstCsv = [
      header,
      `${spotifyId("K")},Synced local track,Local Artist,Local Album,63000,US-SYNC-26-00001,2024-01-01T10:00:00Z`,
      `${spotifyId("L")},Unmatched favorite,Other Artist,Other Album,64000,,2024-01-03T10:00:00Z`,
    ].join("\n");
    const imported = await uploadCsv(context, "Sync_Favorites.csv", firstCsv);
    assert.equal(imported.statusCode, 200, imported.body);
    const playlistId =
      imported.json<SpotifyPlaylistImportResultResponse>().source.playlists[0]!
        .playlistId;

    const synced = await context.app.inject({
      method: "PATCH",
      url: `/api/playlist-imports/spotify/playlists/${playlistId}`,
      headers: context.authorization,
      payload: { syncWithLikes: true },
    });
    assert.equal(synced.statusCode, 200, synced.body);
    assert.equal(
      synced.json<SpotifyPlaylistImportResponse>().playlists[0]?.syncWithLikes,
      true,
    );

    const initialLikes = await context.app.inject({
      method: "GET",
      url: "/api/likes",
      headers: context.authorization,
    });
    assert.equal(initialLikes.statusCode, 200, initialLikes.body);
    assert.equal(initialLikes.json<LikeListResponse>().media.length, 2);
    const initiallyLikedPlaylist = await context.app.inject({
      method: "GET",
      url: "/api/playlists/liked",
      headers: context.authorization,
    });
    assert.equal(
      initiallyLikedPlaylist.statusCode,
      200,
      initiallyLikedPlaylist.body,
    );
    assert.deepEqual(
      initiallyLikedPlaylist
        .json<PlaylistDetailResponse>()
        .entries.map((entry) => entry.title),
      ["Unmatched favorite", "Synced local track"],
    );

    const secondCsv = [
      header,
      `${spotifyId("K")},Synced local track,Local Artist,Local Album,63000,US-SYNC-26-00001,2024-01-05T10:00:00Z`,
      `${spotifyId("L")},Unmatched favorite,Other Artist,Other Album,64000,,2024-01-03T10:00:00Z`,
      `${spotifyId("M")},New synced entry,New Artist,New Album,65000,,2024-01-04T10:00:00Z`,
    ].join("\n");
    const updated = await uploadCsv(context, "Sync_Favorites.csv", secondCsv);
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal(
      updated.json<SpotifyPlaylistImportResultResponse>().source.playlists[0]
        ?.syncWithLikes,
      true,
    );
    const likedPlaylist = await context.app.inject({
      method: "GET",
      url: "/api/playlists/liked",
      headers: context.authorization,
    });
    assert.equal(likedPlaylist.statusCode, 200, likedPlaylist.body);
    assert.deepEqual(
      likedPlaylist
        .json<PlaylistDetailResponse>()
        .entries.map((entry) => entry.title),
      ["Synced local track", "New synced entry", "Unmatched favorite"],
    );

    const disabled = await context.app.inject({
      method: "PATCH",
      url: `/api/playlist-imports/spotify/playlists/${playlistId}`,
      headers: context.authorization,
      payload: { syncWithLikes: false },
    });
    assert.equal(disabled.statusCode, 200, disabled.body);
    const thirdCsv = [
      header,
      `${spotifyId("K")},Synced local track,Local Artist,Local Album,63000,US-SYNC-26-00001,2024-01-01T10:00:00Z`,
      `${spotifyId("L")},Unmatched favorite,Other Artist,Other Album,64000,,2024-01-03T10:00:00Z`,
      `${spotifyId("M")},New synced entry,New Artist,New Album,65000,,2024-01-02T10:00:00Z`,
      `${spotifyId("N")},Not synced later,Later Artist,Later Album,66000,,2024-01-04T10:00:00Z`,
    ].join("\n");
    const afterDisable = await uploadCsv(
      context,
      "Sync_Favorites.csv",
      thirdCsv,
    );
    assert.equal(afterDisable.statusCode, 200, afterDisable.body);
    const likesAfterDisable = await context.app.inject({
      method: "GET",
      url: "/api/likes",
      headers: context.authorization,
    });
    assert.equal(likesAfterDisable.json<LikeListResponse>().media.length, 3);

    const deleted = await context.app.inject({
      method: "DELETE",
      url: `/api/playlist-imports/spotify/playlists/${playlistId}`,
      headers: context.authorization,
    });
    assert.equal(deleted.statusCode, 200, deleted.body);
    assert.deepEqual(
      deleted.json<SpotifyPlaylistImportResponse>().playlists,
      [],
    );
    const deletedDetail = await context.app.inject({
      method: "GET",
      url: `/api/playlists/${playlistId}`,
      headers: context.authorization,
    });
    assert.equal(deletedDetail.statusCode, 404);
    const likesAfterDelete = await context.app.inject({
      method: "GET",
      url: "/api/likes",
      headers: context.authorization,
    });
    assert.equal(likesAfterDelete.json<LikeListResponse>().media.length, 3);
  } finally {
    await context.close();
  }
});

test("Spotify ZIP imports update filenames and preserve omitted playlists", async () => {
  const context = await createTestContext();
  try {
    const likedCsv = [
      SHORT_HEADER,
      `${spotifyId("D")},US-DEF-26-00002,Liked track,Liked album,Liked Artist,60000`,
    ].join("\n");
    const focusCsv = [
      SHORT_HEADER,
      `${spotifyId("E")},US-DEF-26-00003,Focus track,Focus album,Focus Artist,70000`,
    ].join("\n");
    const first = await uploadZip(context, [
      { name: "Liked_Songs.csv", content: likedCsv },
      { name: "Focus_Music.csv", content: focusCsv },
      { name: "__MACOSX/._Ignored.csv", content: "ignored" },
    ]);
    assert.equal(first.statusCode, 200, first.body);
    const initial = first.json<SpotifyPlaylistImportResultResponse>();
    assert.equal(initial.addedPlaylistCount, 2);
    const liked = initial.source.playlists.find(
      (playlist) => playlist.title === "Liked Songs",
    )!;
    const focus = initial.source.playlists.find(
      (playlist) => playlist.title === "Focus Music",
    )!;

    const hidden = await context.app.inject({
      method: "PATCH",
      url: `/api/playlist-imports/spotify/playlists/${liked.playlistId}`,
      headers: context.authorization,
      payload: { enabled: false },
    });
    assert.equal(hidden.statusCode, 200, hidden.body);

    const updatedCsv = [
      SHORT_HEADER,
      `${spotifyId("F")},US-DEF-26-00004,Updated liked track,Liked album,Liked Artist,61000`,
      `${spotifyId("G")},,,Liked Artist,62000`,
    ].join("\n");
    const second = await uploadZip(context, [
      { name: "Liked_Songs.csv", content: updatedCsv },
    ]);
    assert.equal(second.statusCode, 200, second.body);
    const updated = second.json<SpotifyPlaylistImportResultResponse>();
    assert.equal(updated.addedPlaylistCount, 0);
    assert.equal(updated.updatedPlaylistCount, 1);
    assert.equal(updated.source.playlists.length, 2);
    const updatedLiked = updated.source.playlists.find(
      (playlist) => playlist.playlistId === liked.playlistId,
    )!;
    assert.equal(updatedLiked.enabled, false);
    assert.equal(updatedLiked.trackCount, 1);
    assert.equal(
      updated.source.playlists.some(
        (playlist) => playlist.playlistId === focus.playlistId,
      ),
      true,
    );
  } finally {
    await context.close();
  }
});

test("Spotify imports are isolated per user and can be removed", async () => {
  const context = await createTestContext();
  try {
    const member = await createMemberSession(context);
    const memberSource = await context.app.inject({
      method: "GET",
      url: "/api/playlist-imports/spotify",
      headers: { authorization: member.authorization },
    });
    assert.equal(memberSource.statusCode, 200);
    assert.deepEqual(memberSource.json(), {
      importedAt: null,
      playlists: [],
    });

    const imported = await uploadCsv(
      context,
      "Member_List.csv",
      [
        SHORT_HEADER,
        `${spotifyId("H")},US-DEF-26-00005,Member track,Member album,Member Artist,60000`,
      ].join("\n"),
      member.authorization,
    );
    assert.equal(imported.statusCode, 200, imported.body);
    const memberResult = imported.json<SpotifyPlaylistImportResultResponse>();
    assert.equal(memberResult.source.playlists.length, 1);

    const adminSource = await context.app.inject({
      method: "GET",
      url: "/api/playlist-imports/spotify",
      headers: context.authorization,
    });
    assert.deepEqual(adminSource.json(), {
      importedAt: null,
      playlists: [],
    });

    const removed = await context.app.inject({
      method: "DELETE",
      url: "/api/playlist-imports/spotify",
      headers: { authorization: member.authorization },
    });
    assert.equal(removed.statusCode, 204);
    assert.equal(
      await context.database.orm.public.Playlist.first({
        id: memberResult.source.playlists[0]!.playlistId,
      }),
      null,
    );
  } finally {
    await context.close();
  }
});

test("Malformed Spotify imports do not replace existing playlists", async () => {
  const context = await createTestContext();
  try {
    const valid = await uploadCsv(
      context,
      "Stable.csv",
      [
        SHORT_HEADER,
        `${spotifyId("I")},US-DEF-26-00006,Stable track,Stable album,Stable Artist,60000`,
      ].join("\n"),
    );
    assert.equal(valid.statusCode, 200, valid.body);
    const before = valid.json<SpotifyPlaylistImportResultResponse>();

    const invalid = await uploadCsv(
      context,
      "Broken.csv",
      "Track URI,Track Name\nspotify:track:invalid,Missing columns",
    );
    assert.equal(invalid.statusCode, 400, invalid.body);
    assert.equal(invalid.json().error.code, "invalid_spotify_csv");

    const source = await context.app.inject({
      method: "GET",
      url: "/api/playlist-imports/spotify",
      headers: context.authorization,
    });
    assert.equal(source.statusCode, 200);
    assert.deepEqual(source.json(), before.source);
  } finally {
    await context.close();
  }
});

test("Spotify imports reject unsupported and oversized files", async () => {
  const context = await createTestContext();
  try {
    const unsupported = await uploadCsv(
      context,
      "playlists.txt",
      [
        SHORT_HEADER,
        `${spotifyId("J")},US-DEF-26-00007,Text track,Text album,Text Artist,60000`,
      ].join("\n"),
    );
    assert.equal(unsupported.statusCode, 400, unsupported.body);
    assert.equal(unsupported.json().error.code, "invalid_spotify_import");

    const oversized = await uploadCsv(
      context,
      "large.csv",
      Buffer.alloc(10 * 1024 * 1024 + 1, 0x61),
    );
    assert.equal(oversized.statusCode, 413, oversized.body);
    assert.equal(oversized.json().error.code, "spotify_import_too_large");
  } finally {
    await context.close();
  }
});
