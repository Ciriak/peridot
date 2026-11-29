import { createHash } from "node:crypto";
import type {
  SpotifyPlaylistImportResponse,
  SpotifyPlaylistImportResultResponse,
  SpotifyPlaylistImportPlaylistResponse,
} from "@peridot/contracts";
import multipart from "@fastify/multipart";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { parse } from "csv-parse/sync";
import * as yauzl from "yauzl";
import type { ConnectorRegistry } from "./connectors.js";
import type { Database } from "./database.js";
import { sendError } from "./http.js";
import { effectiveMediaFields } from "./media-response.js";
import { message } from "./messages.js";
import { ensureExternalPlaylistMedia } from "./playlist-media-drafts.js";
import type { MediaRow } from "./prisma/models.js";
import {
  parseRecordingIdentityKeys,
  recordingIdentity,
} from "./track-identities.js";
import { normalizeSearchText } from "./search-text.js";

type DatabaseTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];

const IMPORT_KIND = "spotify-export";
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
const MAX_CSV_FILES = 200;
const MAX_TOTAL_TRACKS = 25_000;
const MAX_PLAYLIST_TRACKS = 10_000;
const MAX_CSV_BYTES = 10 * 1024 * 1024;
const MAX_TITLE_LENGTH = 120;
const MAX_SNAPSHOT_LENGTH = 512;
const MAX_TRACK_DURATION_MS = 24 * 60 * 60 * 1_000;
const DURATION_TOLERANCE_MS = 1_000;
const SPOTIFY_TRACK_URI = /^spotify:track:([A-Za-z0-9]{22})$/u;

interface ParsedTrack {
  spotifyId: string;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number | null;
  isrc: string | null;
  addedAt: Date | null;
}

interface ParsedPlaylist {
  externalPlaylistId: string;
  title: string;
  contentHash: string;
  tracks: ParsedTrack[];
  skippedTrackCount: number;
}

interface CsvFile {
  filename: string;
  content: Buffer;
}

interface SpotifyMatcher {
  match(track: ParsedTrack): string | null;
}

class SpotifyImportError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, statusCode = 400) {
    super(code);
    this.name = "SpotifyImportError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function normalizedHeader(value: string): string {
  return value
    .replace(/^\uFEFF/u, "")
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase();
}

function basename(value: string): string {
  return value.split(/[\\/]/u).at(-1)?.trim() ?? "";
}

function playlistMetadata(filename: string): {
  externalPlaylistId: string;
  title: string;
} {
  const stem = basename(filename)
    .replace(/\.csv$/iu, "")
    .normalize("NFC")
    .trim();
  const title = stem.replace(/_/gu, " ").replace(/\s+/gu, " ").trim();
  const externalPlaylistId = normalizeSearchText(title)
    .replace(/\s+/gu, " ")
    .trim();
  if (
    !title ||
    !externalPlaylistId ||
    Array.from(title).length > MAX_TITLE_LENGTH
  ) {
    throw new SpotifyImportError("invalid_spotify_import");
  }
  return { externalPlaylistId, title };
}

function textCell(row: readonly string[], index: number | undefined): string {
  if (index === undefined) return "";
  return (row[index] ?? "").trim();
}

function durationCell(
  row: readonly string[],
  index: number | undefined,
): number | null {
  const value = textCell(row, index);
  if (!value) return null;
  if (!/^\d+$/u.test(value)) return null;
  const duration = Number(value);
  return Number.isSafeInteger(duration) &&
    duration >= 0 &&
    duration <= MAX_TRACK_DURATION_MS
    ? duration
    : null;
}

function isrcCell(value: string): string | null {
  const isrc = value.replace(/\s+/gu, "").toUpperCase();
  return isrc && isrc.length <= 32 ? isrc : null;
}

function addedAtCell(value: string): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseCsvPlaylist(file: CsvFile): ParsedPlaylist {
  let rows: string[][];
  try {
    rows = parse(file.content, {
      bom: true,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: true,
      trim: true,
    }) as string[][];
  } catch {
    throw new SpotifyImportError("invalid_spotify_csv");
  }
  const header = rows.shift()?.map(normalizedHeader) ?? [];
  if (!header.length) throw new SpotifyImportError("invalid_spotify_csv");

  function column(...names: string[]): number | undefined {
    const normalized = names.map(normalizedHeader);
    const index = header.findIndex((name) => normalized.includes(name));
    return index >= 0 ? index : undefined;
  }

  const uriColumn = column("track uri");
  const titleColumn = column("track name", "title");
  const artistColumn = column(
    "artist name(s)",
    "artist names",
    "artist name",
    "artists",
  );
  const albumColumn = column("album name", "album");
  const durationColumn = column(
    "track duration (ms)",
    "duration (ms)",
    "duration_ms",
  );
  const isrcColumn = column("isrc");
  const addedAtColumn = column("added at", "added_at");
  if (
    uriColumn === undefined ||
    titleColumn === undefined ||
    artistColumn === undefined
  ) {
    throw new SpotifyImportError("invalid_spotify_csv");
  }

  const tracks: ParsedTrack[] = [];
  const identities = new Set<string>();
  let skippedTrackCount = 0;
  for (const row of rows) {
    const uri = textCell(row, uriColumn);
    const spotifyId = SPOTIFY_TRACK_URI.exec(uri)?.[1] ?? null;
    const title = textCell(row, titleColumn);
    const artist = textCell(row, artistColumn);
    const album = textCell(row, albumColumn) || null;
    if (
      !spotifyId ||
      !title ||
      !artist ||
      Array.from(title).length > MAX_SNAPSHOT_LENGTH ||
      Array.from(artist).length > MAX_SNAPSHOT_LENGTH ||
      (album !== null && Array.from(album).length > MAX_SNAPSHOT_LENGTH) ||
      identities.has(spotifyId)
    ) {
      skippedTrackCount += 1;
      continue;
    }
    identities.add(spotifyId);
    tracks.push({
      spotifyId,
      title,
      artist,
      album,
      durationMs: durationCell(row, durationColumn),
      isrc: isrcCell(textCell(row, isrcColumn)),
      addedAt: addedAtCell(textCell(row, addedAtColumn)),
    });
    if (tracks.length > MAX_PLAYLIST_TRACKS) {
      throw new SpotifyImportError("spotify_import_too_large", 413);
    }
  }
  if (rows.length > 0 && tracks.length === 0) {
    throw new SpotifyImportError("invalid_spotify_csv");
  }

  return {
    ...playlistMetadata(file.filename),
    contentHash: createHash("sha256").update(file.content).digest("hex"),
    tracks,
    skippedTrackCount,
  };
}

function pathIsUnsafe(filename: string): boolean {
  const normalized = filename.replace(/\\/gu, "/");
  return (
    normalized.startsWith("/") ||
    /^[A-Za-z]:\//u.test(normalized) ||
    normalized.split("/").includes("..")
  );
}

async function readZipCsvFiles(content: Buffer): Promise<CsvFile[]> {
  const files = await new Promise<CsvFile[]>((resolve, reject) => {
    yauzl.fromBuffer(
      content,
      {
        lazyEntries: true,
        validateEntrySizes: true,
      },
      (openError, zipFile) => {
        if (openError || !zipFile) {
          reject(new SpotifyImportError("invalid_spotify_zip"));
          return;
        }

        const files: CsvFile[] = [];
        let finished = false;
        let totalUncompressedBytes = 0;

        function fail(error: unknown): void {
          if (finished) return;
          finished = true;
          zipFile.close();
          reject(
            error instanceof SpotifyImportError
              ? error
              : new SpotifyImportError("invalid_spotify_zip"),
          );
        }

        function complete(): void {
          if (finished) return;
          finished = true;
          resolve(files);
        }

        zipFile.on("error", fail);
        zipFile.on("end", complete);
        zipFile.on("entry", (entry) => {
          try {
            if (pathIsUnsafe(entry.fileName)) {
              fail(new SpotifyImportError("invalid_spotify_zip"));
              return;
            }
            const segments = entry.fileName.replace(/\\/gu, "/").split("/");
            const filename = segments.at(-1) ?? "";
            totalUncompressedBytes += entry.uncompressedSize;
            if (totalUncompressedBytes > MAX_UNCOMPRESSED_BYTES) {
              fail(new SpotifyImportError("spotify_import_too_large", 413));
              return;
            }
            if (
              entry.fileName.endsWith("/") ||
              segments.includes("__MACOSX") ||
              filename.startsWith(".") ||
              !filename.toLowerCase().endsWith(".csv")
            ) {
              zipFile.readEntry();
              return;
            }
            if (entry.uncompressedSize > MAX_CSV_BYTES) {
              fail(new SpotifyImportError("spotify_import_too_large", 413));
              return;
            }
            if (files.length >= MAX_CSV_FILES) {
              fail(new SpotifyImportError("spotify_import_too_large", 413));
              return;
            }
            zipFile.openReadStream(entry, (streamError, stream) => {
              if (streamError || !stream) {
                fail(new SpotifyImportError("invalid_spotify_zip"));
                return;
              }
              const chunks: Buffer[] = [];
              let size = 0;
              stream.on("data", (chunk: Buffer) => {
                size += chunk.length;
                if (size > MAX_CSV_BYTES) {
                  stream.destroy();
                  fail(new SpotifyImportError("spotify_import_too_large", 413));
                  return;
                }
                chunks.push(chunk);
              });
              stream.on("error", () =>
                fail(new SpotifyImportError("invalid_spotify_zip")),
              );
              stream.on("end", () => {
                if (finished) return;
                files.push({
                  filename,
                  content: Buffer.concat(chunks, size),
                });
                zipFile.readEntry();
              });
            });
          } catch (error) {
            fail(error);
          }
        });
        zipFile.readEntry();
      },
    );
  });
  if (!files.length) throw new SpotifyImportError("invalid_spotify_zip");
  return files;
}

async function parseSpotifyImport(
  filename: string,
  content: Buffer,
): Promise<ParsedPlaylist[]> {
  if (content.length > MAX_UPLOAD_BYTES) {
    throw new SpotifyImportError("spotify_import_too_large", 413);
  }
  const safeName = basename(filename);
  const isZip =
    safeName.toLowerCase().endsWith(".zip") ||
    (content[0] === 0x50 &&
      content[1] === 0x4b &&
      content[2] === 0x03 &&
      content[3] === 0x04);
  const files =
    safeName.toLowerCase().endsWith(".csv") && !isZip
      ? [{ filename: safeName, content }]
      : isZip
        ? await readZipCsvFiles(content)
        : [];
  if (!files.length) throw new SpotifyImportError("invalid_spotify_import");

  const playlists = files.map(parseCsvPlaylist);
  const identities = new Set<string>();
  let totalTracks = 0;
  for (const playlist of playlists) {
    if (identities.has(playlist.externalPlaylistId)) {
      throw new SpotifyImportError("invalid_spotify_import");
    }
    identities.add(playlist.externalPlaylistId);
    totalTracks += playlist.tracks.length;
  }
  if (totalTracks > MAX_TOTAL_TRACKS) {
    throw new SpotifyImportError("spotify_import_too_large", 413);
  }
  return playlists;
}

function artistIdentity(values: readonly string[]): string {
  return values.map(normalizeSearchText).filter(Boolean).sort().join("\u0000");
}

function snapshotArtistIdentity(value: string): string {
  return artistIdentity(value.split(/\s*;\s*|\s*,\s*/u));
}

async function createSpotifyMatcher(
  database: Database,
  tracks: readonly ParsedTrack[],
): Promise<SpotifyMatcher> {
  const identities = new Set(
    tracks.flatMap((track) => {
      const identity = track.isrc
        ? recordingIdentity("isrc", track.isrc)
        : null;
      return identity ? [identity] : [];
    }),
  );
  const identityMatches = new Map<string, Set<string>>(
    [...identities].map((identity) => [identity, new Set<string>()]),
  );
  const copies = await database.orm.public.MediaCopy.select(
    "mediaId",
    "recordingIdentityKeys",
  ).all();
  for (const copy of copies) {
    for (const identity of parseRecordingIdentityKeys(
      copy.recordingIdentityKeys,
    )) {
      identityMatches.get(identity)?.add(copy.mediaId);
    }
  }

  const titles = [
    ...new Set(
      tracks.map((track) => normalizeSearchText(track.title)).filter(Boolean),
    ),
  ];
  const candidateIds = new Set<string>();
  for (let index = 0; index < titles.length; index += 400) {
    const batch = titles.slice(index, index + 400);
    const projections = await database.orm.public.CatalogMedia.where(
      (projection) => projection.normalizedTitle.in(batch),
    ).all();
    for (const projection of projections) candidateIds.add(projection.id);
  }

  const mediaRows: MediaRow[] = [];
  const ids = [...candidateIds];
  for (let index = 0; index < ids.length; index += 400) {
    mediaRows.push(
      ...(await database.orm.public.Media.where((media) =>
        media.id.in(ids.slice(index, index + 400)),
      ).all()),
    );
  }
  const byTitle = new Map<
    string,
    Array<{ id: string; artist: string; durationMs: number | null }>
  >();
  for (const media of mediaRows) {
    const effective = effectiveMediaFields(media);
    const title = normalizeSearchText(effective.title);
    const candidates = byTitle.get(title) ?? [];
    candidates.push({
      id: media.id,
      artist: artistIdentity(effective.artists),
      durationMs: effective.durationMs,
    });
    byTitle.set(title, candidates);
  }

  return {
    match(track) {
      if (track.isrc) {
        const identity = recordingIdentity("isrc", track.isrc);
        const matches = identity
          ? (identityMatches.get(identity) ?? new Set<string>())
          : new Set<string>();
        if (matches.size === 1) return [...matches][0] ?? null;
      }
      if (track.durationMs === null) return null;
      const artist = snapshotArtistIdentity(track.artist);
      if (!artist) return null;
      const candidates = byTitle.get(normalizeSearchText(track.title)) ?? [];
      const matches = candidates.filter(
        (candidate) =>
          candidate.artist === artist &&
          candidate.durationMs !== null &&
          Math.abs(candidate.durationMs - track.durationMs!) <=
            DURATION_TOLERANCE_MS,
      );
      return matches.length === 1 ? matches[0]!.id : null;
    },
  };
}

function itemIdentity(spotifyId: string): string {
  return `external:spotify:${encodeURIComponent(spotifyId)}`;
}

async function addPlaylistMediaToLikes(
  transaction: DatabaseTransaction,
  userId: string,
  playlistId: string,
): Promise<void> {
  const items = await transaction.orm.public.PlaylistItem.where({
    playlistId,
  }).all();
  const addedAtByMediaId = new Map<string, Date | null>();
  for (const item of items) {
    let mediaId = item.mediaId;
    if (!mediaId && item.externalTrackId) {
      mediaId = (
        await ensureExternalPlaylistMedia(transaction, {
          provider: item.externalProvider ?? "spotify",
          externalTrackId: item.externalTrackId,
          title: item.snapshotTitle,
          artist: item.snapshotArtist,
          album: item.snapshotAlbum,
          durationMs: item.snapshotDuration,
        })
      ).id;
      await transaction.orm.public.PlaylistItem.where({ id: item.id }).update({
        mediaId,
      });
    }
    if (mediaId) {
      const previousAddedAt = addedAtByMediaId.get(mediaId);
      if (
        !addedAtByMediaId.has(mediaId) ||
        (item.addedAt &&
          (!previousAddedAt ||
            item.addedAt.getTime() > previousAddedAt.getTime()))
      ) {
        addedAtByMediaId.set(mediaId, item.addedAt);
      }
    }
  }
  if (!addedAtByMediaId.size) return;

  const uniqueMediaIds = [...addedAtByMediaId.keys()];
  const existingLikes = await transaction.orm.public.MediaLike.where({ userId })
    .where((like) => like.mediaId.in(uniqueMediaIds))
    .select("mediaId")
    .all();
  const likedMediaIds = new Set(existingLikes.map((like) => like.mediaId));
  for (const mediaId of uniqueMediaIds) {
    const addedAt = addedAtByMediaId.get(mediaId);
    if (likedMediaIds.has(mediaId)) {
      if (!addedAt) continue;
      await transaction.orm.public.MediaLike.where({
        userId,
        mediaId,
      }).update({ createdAt: addedAt });
      continue;
    }
    await transaction.orm.public.MediaLike.create({
      userId,
      mediaId,
      ...(addedAt ? { createdAt: addedAt } : {}),
    });
  }
}

async function readUpload(
  request: FastifyRequest,
): Promise<{ filename: string; content: Buffer }> {
  let file;
  try {
    file = await request.file();
  } catch {
    throw new SpotifyImportError("spotify_import_too_large", 413);
  }
  if (!file || file.fieldname !== "file" || !file.filename) {
    throw new SpotifyImportError("invalid_spotify_import");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of file.file) {
    size += chunk.length;
    if (size > MAX_UPLOAD_BYTES) {
      throw new SpotifyImportError("spotify_import_too_large", 413);
    }
    chunks.push(chunk);
  }
  if (file.file.truncated) {
    throw new SpotifyImportError("spotify_import_too_large", 413);
  }
  return {
    filename: basename(file.filename),
    content: Buffer.concat(chunks, size),
  };
}

async function importSourceResponse(
  database: Database,
  userId: string,
): Promise<SpotifyPlaylistImportResponse> {
  const account = await database.orm.public.PlaylistAccount.first({
    userId,
    kind: IMPORT_KIND,
  });
  if (!account) return { importedAt: null, playlists: [] };

  const links = await database.orm.public.PlaylistLink.where({
    accountId: account.id,
  })
    .orderBy((link) => link.createdAt.asc())
    .all();
  const playlists = links.length
    ? await database.orm.public.Playlist.where((playlist) =>
        playlist.id.in(links.map((link) => link.playlistId)),
      ).all()
    : [];
  const playlistById = new Map(
    playlists.map((playlist) => [playlist.id, playlist]),
  );
  const items = links.length
    ? await database.orm.public.PlaylistItem.where((item) =>
        item.playlistId.in(links.map((link) => link.playlistId)),
      )
        .select("playlistId", "matchStatus")
        .all()
    : [];
  const counts = new Map<
    string,
    { trackCount: number; matchedTrackCount: number }
  >();
  for (const item of items) {
    const count = counts.get(item.playlistId) ?? {
      trackCount: 0,
      matchedTrackCount: 0,
    };
    count.trackCount += 1;
    if (item.matchStatus === "matched") count.matchedTrackCount += 1;
    counts.set(item.playlistId, count);
  }

  const importedAtCandidates = links.flatMap((link) =>
    link.lastSyncedAt ? [link.lastSyncedAt] : [],
  );
  const importedAt = importedAtCandidates.length
    ? new Date(
        Math.max(...importedAtCandidates.map((date) => date.getTime())),
      ).toISOString()
    : account.updatedAt.toISOString();
  const responsePlaylists = links.flatMap(
    (link): SpotifyPlaylistImportPlaylistResponse[] => {
      const playlist = playlistById.get(link.playlistId);
      if (!playlist) return [];
      const count = counts.get(link.playlistId) ?? {
        trackCount: 0,
        matchedTrackCount: 0,
      };
      return [
        {
          playlistId: playlist.id,
          title: playlist.name,
          trackCount: count.trackCount,
          matchedTrackCount: count.matchedTrackCount,
          enabled: account.enabled === 1 && link.enabled === 1,
          syncWithLikes: link.syncWithLikes === 1,
          updatedAt: playlist.updatedAt.toISOString(),
        },
      ];
    },
  );
  return { importedAt, playlists: responsePlaylists };
}

function importErrorResponse(
  reply: Parameters<typeof sendError>[0],
  error: SpotifyImportError,
) {
  return sendError(
    reply,
    error.statusCode,
    error.code,
    "The Spotify export could not be imported.",
    message(
      error.code === "spotify_import_too_large"
        ? "api.message.spotifyImportTooLarge"
        : "api.message.spotifyImportInvalid",
    ),
  );
}

export async function registerSpotifyPlaylistImportRoutes(
  app: FastifyInstance,
  database: Database,
  connectors: ConnectorRegistry,
  invalidateOverview: (userId: string) => void,
): Promise<void> {
  connectors.require(IMPORT_KIND, "playlist-import");
  const importLocks = new Map<string, Promise<void>>();

  async function exclusive<T>(userId: string, work: () => Promise<T>) {
    const previous = importLocks.get(userId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    importLocks.set(userId, tail);
    await previous.catch(() => undefined);
    try {
      return await work();
    } finally {
      release();
      if (importLocks.get(userId) === tail) importLocks.delete(userId);
    }
  }

  await app.register(multipart, {
    limits: {
      fields: 0,
      files: 1,
      fileSize: MAX_UPLOAD_BYTES,
      parts: 1,
    },
  });

  app.get(
    "/api/playlist-imports/spotify",
    async (request): Promise<SpotifyPlaylistImportResponse> =>
      importSourceResponse(database, request.authenticatedUser!.id),
  );

  app.post(
    "/api/playlist-imports/spotify",
    async (
      request,
      reply,
    ): Promise<SpotifyPlaylistImportResultResponse | undefined> => {
      const userId = request.authenticatedUser!.id;
      try {
        const result = await exclusive(userId, async () => {
          const upload = await readUpload(request);
          const parsed = await parseSpotifyImport(
            upload.filename,
            upload.content,
          );
          const matcher = await createSpotifyMatcher(
            database,
            parsed.flatMap((playlist) => playlist.tracks),
          );
          const prepared = new Map<
            string,
            Array<{
              item: ParsedTrack;
              position: number;
              mediaId: string | null;
            }>
          >();
          for (const playlist of parsed) {
            const items = [];
            for (const [position, item] of playlist.tracks.entries()) {
              items.push({
                item,
                position,
                mediaId: matcher.match(item),
              });
            }
            prepared.set(playlist.externalPlaylistId, items);
          }

          const counts = await database.transaction(async (transaction) => {
            let account = await transaction.orm.public.PlaylistAccount.first({
              userId,
              kind: IMPORT_KIND,
            });
            account ??= await transaction.orm.public.PlaylistAccount.create({
              userId,
              kind: IMPORT_KIND,
              name: "Spotify",
              configuration: "{}",
              enabled: 1,
            });
            const links = await transaction.orm.public.PlaylistLink.where({
              accountId: account.id,
            }).all();
            const linksByExternalId = new Map(
              links.map((link) => [link.externalPlaylistId, link]),
            );
            const playlistIds = links.map((link) => link.playlistId);
            const playlists = playlistIds.length
              ? await transaction.orm.public.Playlist.where((playlist) =>
                  playlist.id.in(playlistIds),
                ).all()
              : [];
            const playlistsById = new Map(
              playlists.map((playlist) => [playlist.id, playlist]),
            );
            let addedPlaylistCount = 0;
            let updatedPlaylistCount = 0;
            let unmatchedTrackCount = 0;

            for (const playlist of parsed) {
              const existingLink = linksByExternalId.get(
                playlist.externalPlaylistId,
              );
              let playlistRow = existingLink
                ? playlistsById.get(existingLink.playlistId)
                : undefined;
              const now = new Date();
              if (!playlistRow) {
                playlistRow = await transaction.orm.public.Playlist.create({
                  userId,
                  kind: "external",
                  name: playlist.title,
                });
                await transaction.orm.public.PlaylistLink.create({
                  playlistId: playlistRow.id,
                  accountId: account.id,
                  externalPlaylistId: playlist.externalPlaylistId,
                  syncMode: "import",
                  remoteVersion: playlist.contentHash,
                  syncCursor: playlist.contentHash,
                  lastSyncedAt: now,
                  enabled: 1,
                });
                addedPlaylistCount += 1;
              } else {
                await transaction.orm.public.Playlist.where({
                  id: playlistRow.id,
                }).update({
                  name: playlist.title,
                  updatedAt: now,
                });
                await transaction.orm.public.PlaylistLink.where({
                  id: existingLink!.id,
                }).update({
                  remoteVersion: playlist.contentHash,
                  lastSyncedAt: now,
                  syncCursor: playlist.contentHash,
                });
                updatedPlaylistCount += 1;
              }

              const previousItems =
                await transaction.orm.public.PlaylistItem.where({
                  playlistId: playlistRow.id,
                }).all();
              const previousByIdentity = new Map(
                previousItems.map((item) => [item.identityKey, item]),
              );
              const incomingIdentities = new Set(
                (prepared.get(playlist.externalPlaylistId) ?? []).map(
                  ({ item }) => itemIdentity(item.spotifyId),
                ),
              );
              const removedItemIds = previousItems
                .filter((item) => !incomingIdentities.has(item.identityKey))
                .map((item) => item.id);
              if (removedItemIds.length) {
                await transaction.orm.public.PlaylistItem.where((item) =>
                  item.id.in(removedItemIds),
                ).delete();
              }
              for (const preparedItem of prepared.get(
                playlist.externalPlaylistId,
              ) ?? []) {
                const { item, position, mediaId } = preparedItem;
                if (!mediaId) unmatchedTrackCount += 1;
                const identity = itemIdentity(item.spotifyId);
                const existingItem = previousByIdentity.get(identity);
                const importedMediaId =
                  mediaId ??
                  existingItem?.mediaId ??
                  (
                    await ensureExternalPlaylistMedia(transaction, {
                      provider: "spotify",
                      externalTrackId: item.spotifyId,
                      title: item.title,
                      artist: item.artist,
                      album: item.album,
                      durationMs: item.durationMs,
                    })
                  ).id;
                const itemValues = {
                  position,
                  mediaId: importedMediaId,
                  externalProvider: "spotify",
                  externalTrackId: item.spotifyId,
                  matchStatus: mediaId ? "matched" : "unmatched",
                  snapshotTitle: item.title,
                  snapshotArtist: item.artist,
                  snapshotAlbum: item.album,
                  snapshotDuration: item.durationMs,
                  addedAt: item.addedAt,
                };
                if (existingItem) {
                  await transaction.orm.public.PlaylistItem.where({
                    id: existingItem.id,
                  }).update(itemValues);
                } else {
                  await transaction.orm.public.PlaylistItem.create({
                    playlistId: playlistRow.id,
                    identityKey: identity,
                    ...itemValues,
                  });
                }
              }
              if (existingLink?.syncWithLikes === 1) {
                await addPlaylistMediaToLikes(
                  transaction,
                  userId,
                  playlistRow.id,
                );
              }
            }
            await transaction.orm.public.PlaylistAccount.where({
              id: account.id,
            }).update({ updatedAt: new Date() });
            return {
              addedPlaylistCount,
              updatedPlaylistCount,
              unmatchedTrackCount,
            };
          });

          return {
            source: await importSourceResponse(database, userId),
            ...counts,
            skippedTrackCount: parsed.reduce(
              (total, playlist) => total + playlist.skippedTrackCount,
              0,
            ),
          } satisfies SpotifyPlaylistImportResultResponse;
        });
        invalidateOverview(userId);
        return result;
      } catch (error) {
        if (error instanceof SpotifyImportError) {
          return importErrorResponse(reply, error);
        }
        throw error;
      }
    },
  );

  app.patch<{
    Params: { playlistId: string };
    Body: { enabled?: unknown; syncWithLikes?: unknown };
  }>(
    "/api/playlist-imports/spotify/playlists/:playlistId",
    async (
      request,
      reply,
    ): Promise<SpotifyPlaylistImportResponse | undefined> => {
      const enabled = request.body?.enabled;
      const syncWithLikes = request.body?.syncWithLikes;
      if (
        (enabled !== undefined && typeof enabled !== "boolean") ||
        (syncWithLikes !== undefined && typeof syncWithLikes !== "boolean") ||
        (enabled === undefined && syncWithLikes === undefined)
      ) {
        return sendError(
          reply,
          400,
          "invalid_spotify_import",
          "Choose a supported Spotify playlist action.",
          message("api.message.spotifyImportInvalid"),
        );
      }
      const userId = request.authenticatedUser!.id;
      const response = await exclusive(userId, async () => {
        const account = await database.orm.public.PlaylistAccount.first({
          userId,
          kind: IMPORT_KIND,
        });
        const link = account
          ? await database.orm.public.PlaylistLink.first({
              accountId: account.id,
              playlistId: request.params.playlistId,
            })
          : null;
        if (!link) return null;

        await database.transaction(async (transaction) => {
          if (typeof enabled === "boolean") {
            await transaction.orm.public.PlaylistLink.where({
              id: link.id,
            }).update({ enabled: enabled ? 1 : 0 });
          }
          if (typeof syncWithLikes === "boolean") {
            await transaction.orm.public.PlaylistLink.where({
              id: link.id,
            }).update({ syncWithLikes: syncWithLikes ? 1 : 0 });
            if (syncWithLikes) {
              await addPlaylistMediaToLikes(
                transaction,
                userId,
                link.playlistId,
              );
            }
          }
        });
        return importSourceResponse(database, userId);
      });
      if (!response) {
        return sendError(
          reply,
          404,
          "playlist_not_found",
          "Playlist not found",
          message("api.message.playlistNotFound"),
        );
      }
      invalidateOverview(userId);
      return response;
    },
  );

  app.delete<{ Params: { playlistId: string } }>(
    "/api/playlist-imports/spotify/playlists/:playlistId",
    async (
      request,
      reply,
    ): Promise<SpotifyPlaylistImportResponse | undefined> => {
      const userId = request.authenticatedUser!.id;
      const response = await exclusive(userId, async () => {
        const account = await database.orm.public.PlaylistAccount.first({
          userId,
          kind: IMPORT_KIND,
        });
        const link = account
          ? await database.orm.public.PlaylistLink.first({
              accountId: account.id,
              playlistId: request.params.playlistId,
            })
          : null;
        if (!link) return null;

        await database.orm.public.Playlist.where({
          id: link.playlistId,
        }).delete();
        return importSourceResponse(database, userId);
      });
      if (!response) {
        return sendError(
          reply,
          404,
          "playlist_not_found",
          "Playlist not found",
          message("api.message.playlistNotFound"),
        );
      }
      invalidateOverview(userId);
      return response;
    },
  );

  app.delete(
    "/api/playlist-imports/spotify",
    async (request, reply): Promise<void> => {
      const userId = request.authenticatedUser!.id;
      await exclusive(userId, async () => {
        const account = await database.orm.public.PlaylistAccount.first({
          userId,
          kind: IMPORT_KIND,
        });
        if (!account) return;
        await database.transaction(async (transaction) => {
          const links = await transaction.orm.public.PlaylistLink.where({
            accountId: account.id,
          }).all();
          if (links.length) {
            await transaction.orm.public.Playlist.where((playlist) =>
              playlist.id.in(links.map((link) => link.playlistId)),
            ).delete();
          }
          await transaction.orm.public.PlaylistAccount.where({
            id: account.id,
          }).delete();
        });
        invalidateOverview(userId);
      });
      return reply.code(204).send();
    },
  );
}
