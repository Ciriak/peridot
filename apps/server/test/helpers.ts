import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { TaskResponse } from "@peridot/contracts";
import { buildApp } from "../src/app.js";
import { artworkCacheDirectory } from "../src/artwork-cache.js";
import type { ConnectorRuntimeDefinition } from "../src/connectors.js";
import { localCredentialKeyFile } from "../src/credential-store.js";
import { createDatabase, type Database } from "../src/database.js";
import { ServerLogBuffer, serverLogFilePath } from "../src/server-log.js";
import { createJellyfinIntegration } from "../src/jellyfin/index.js";
import type { LibrarySourceConnectorDefinition } from "../src/source-integrations.js";
import type { UpdateService } from "../src/updates.js";
import {
  createDatabaseFromTemplate,
  dropTestDatabase,
} from "./test-database.js";

export interface TestContext {
  app: FastifyInstance;
  database: Database;
  databaseUrl: string;
  dataDirectory: string;
  credentialKeyFile: string;
  artworkRoot: string;
  libraryRoot: string;
  root: string;
  authorization: { authorization: string };
  logBuffer: ServerLogBuffer;
  close(): Promise<void>;
}

export async function createMediaFixture(
  context: Pick<TestContext, "database" | "libraryRoot">,
  input: {
    media: Record<string, unknown>;
    copy?: Record<string, unknown>;
  },
) {
  const librarySourceId =
    typeof input.copy?.librarySourceId === "string"
      ? input.copy.librarySourceId
      : (
          await context.database.orm.public.LibrarySource.first({
            kind: "path",
            removedAt: null,
          })
        )?.id;
  if (!librarySourceId) {
    throw new Error("A library source is required for a media fixture.");
  }
  const mediaInput = {
    mediaType: "music",
    mediaTypeOrigin: "fallback",
    title: "Test media",
    artist: "Test artist",
    ...input.media,
  };
  const media = await context.database.orm.public.Media.create(
    mediaInput as never,
  );
  const copy = await context.database.orm.public.MediaCopy.create({
    mediaId: media.id,
    librarySourceId,
    relativePath: `fixtures/${randomUUID()}.mp3`,
    mediaType: media.mediaType,
    mediaTypeOrigin: media.mediaTypeOrigin,
    title: media.title,
    artist: media.artist,
    artistCredits: media.artistCredits,
    albumArtist: media.albumArtist,
    albumArtistCredits: media.albumArtistCredits,
    album: media.album,
    genres: media.genres,
    discNumber: media.discNumber,
    trackNumber: media.trackNumber,
    durationMs: media.durationMs,
    publishedAt: media.publishedAt,
    coverId: media.coverId,
    recordingIdentityKeys: "[]",
    audioLossless: 0,
    audioBitrate: null,
    mimeType: "audio/mpeg",
    fileSizeBytes: 1n,
    fileModifiedAt: new Date(0),
    available: 1,
    metadataVersion: 1,
    ...input.copy,
  } as never);
  return { media, copy };
}

export interface TestContextOptions {
  logger?: boolean;
  webOrigins?: string[];
  restartServer?: () => void;
  metadataFetch?: typeof fetch;
  metadataRequestIntervalMs?: number;
  discogsFetch?: typeof fetch;
  discogsRequestIntervalMs?: number;
  jellyfinFetch?: typeof fetch;
  jellyfinRequestTimeoutMs?: number;
  qbittorrentFetch?: typeof fetch;
  credentialEncryptionKey?: string;
  enableSourceRefreshScheduler?: boolean;
  updateService?: UpdateService;
  webRoot?: string;
  persistedLogLines?: string[];
  additionalSourceIntegrations?: readonly LibrarySourceConnectorDefinition[];
  connectors?: readonly ConnectorRuntimeDefinition[];
}

export async function createTestContext(
  options: TestContextOptions = {},
): Promise<TestContext> {
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "peridot-server-")),
  );
  const libraryRoot = path.join(root, "music");
  const dataDirectory = path.join(root, "data");
  await Promise.all([mkdir(libraryRoot), mkdir(dataDirectory)]);
  const templateUrl = process.env.PERIDOT_TEST_DB_TEMPLATE_URL;
  if (!templateUrl) {
    throw new Error(
      "Run server tests through pnpm test so the Prisma 8 test database is prepared.",
    );
  }
  const testDatabase = await createDatabaseFromTemplate(templateUrl);
  const databaseUrl = testDatabase.url;
  const database = createDatabase(databaseUrl);
  const logPath = serverLogFilePath(dataDirectory);
  if (options.persistedLogLines?.length) {
    await writeFile(
      logPath,
      `${options.persistedLogLines.join("\n")}\n`,
      "utf8",
    );
  }
  const logBuffer = new ServerLogBuffer(logPath);
  const metadataFetch =
    options.metadataFetch ??
    (async () => Response.json({ releases: [], recordings: [] }));
  const discogsFetch =
    options.discogsFetch ??
    (async (input: string | URL | Request) =>
      new URL(String(input)).pathname.endsWith("/oauth/identity")
        ? Response.json({ username: "test-discogs-owner" })
        : new Response("not found", { status: 404 }));
  const metadataRequestIntervalMs = options.metadataRequestIntervalMs ?? 0;
  const credentialKeyFile = localCredentialKeyFile(dataDirectory);
  const app = await buildApp({
    config: {
      dataDirectory,
      databaseUrl,
      libraryRoot,
      webOrigins: options.webOrigins ?? ["http://127.0.0.1:17430"],
      ...(options.credentialEncryptionKey
        ? { credentialEncryptionKey: options.credentialEncryptionKey }
        : {}),
    },
    database,
    logger: options.logger ?? false,
    logBuffer,
    ...(options.restartServer ? { restartServer: options.restartServer } : {}),
    metadataFetch,
    metadataRequestIntervalMs,
    discogsFetch,
    sourceIntegrations: [
      createJellyfinIntegration({
        ...(options.jellyfinFetch ? { fetch: options.jellyfinFetch } : {}),
        ...(options.jellyfinRequestTimeoutMs !== undefined
          ? { requestTimeoutMs: options.jellyfinRequestTimeoutMs }
          : {}),
      }),
      ...(options.additionalSourceIntegrations ?? []),
    ],
    ...(options.connectors ? { connectors: options.connectors } : {}),
    ...(options.qbittorrentFetch
      ? { qbittorrentFetch: options.qbittorrentFetch }
      : {}),
    ...(options.discogsRequestIntervalMs !== undefined
      ? { discogsRequestIntervalMs: options.discogsRequestIntervalMs }
      : { discogsRequestIntervalMs: 0 }),
    ...(options.enableSourceRefreshScheduler
      ? { enableSourceRefreshScheduler: true }
      : {}),
    enableStartupMediaMatch: false,
    ...(options.updateService ? { updateService: options.updateService } : {}),
    ...(options.webRoot ? { webRoot: options.webRoot } : {}),
  });
  const bootstrap = await app.inject({
    method: "POST",
    url: "/api/auth/bootstrap",
    payload: {
      email: "admin@example.com",
      displayName: "Test Admin",
      password: "test-password-with-12-characters",
    },
  });
  if (bootstrap.statusCode !== 201) throw new Error(bootstrap.body);
  const authorization = {
    authorization: `Bearer ${bootstrap.json<{ token: string }>().token}`,
  };
  return {
    app,
    database,
    databaseUrl,
    dataDirectory,
    credentialKeyFile,
    artworkRoot: artworkCacheDirectory(dataDirectory),
    libraryRoot,
    root,
    authorization,
    logBuffer,
    async close() {
      await app.close();
      await database.close();
      await dropTestDatabase(testDatabase.name);
      await rm(root, { recursive: true, force: true });
    },
  };
}

export async function createMemberSession(
  context: TestContext,
): Promise<{ authorization: string }> {
  const user = await context.database.orm.public.User.create({
    email: "member@example.com",
    displayName: "Test Member",
    normalizedDisplayName: "test member",
    passwordHash: "unused",
    role: "member",
  });
  const token = "member-session-token";
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await context.database.orm.public.Session.create({
    tokenHash,
    expiresAt: new Date(Date.now() + 60_000),
    userId: user.id,
  });
  return { authorization: `Bearer ${token}` };
}

export function createWav(durationMilliseconds = 100): Buffer {
  const sampleRate = 8000;
  const channels = 1;
  const bitsPerSample = 8;
  const dataLength = Math.max(
    1,
    Math.round((sampleRate * durationMilliseconds) / 1000),
  );
  const buffer = Buffer.alloc(44 + dataLength, 128);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataLength, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE((sampleRate * channels * bitsPerSample) / 8, 28);
  buffer.writeUInt16LE((channels * bitsPerSample) / 8, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataLength, 40);
  return buffer;
}

function synchsafeInteger(value: number): Buffer {
  const encoded = Buffer.alloc(4);
  encoded[0] = (value >>> 21) & 0x7f;
  encoded[1] = (value >>> 14) & 0x7f;
  encoded[2] = (value >>> 7) & 0x7f;
  encoded[3] = value & 0x7f;
  return encoded;
}

function id3TextFrame(id: string, value: string): Buffer {
  const payload = Buffer.concat([Buffer.from([3]), Buffer.from(value, "utf8")]);
  return id3Frame(id, payload);
}

function id3Frame(id: string, payload: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from(id, "ascii"),
    synchsafeInteger(payload.length),
    Buffer.from([0, 0]),
    payload,
  ]);
}

export function createTaggedMp3(tags: {
  title: string;
  artist: string;
  albumArtist?: string;
  album: string;
  genres?: string[];
  date?: string;
  podcast?: boolean;
  releaseTypes?: string[];
  discNumber: number;
  trackNumber: number;
  cover?: {
    mimeType: string;
    data: Buffer;
  };
}): Buffer {
  const frameBuffers = [
    id3TextFrame("TIT2", tags.title),
    id3TextFrame("TPE1", tags.artist),
    ...(tags.albumArtist ? [id3TextFrame("TPE2", tags.albumArtist)] : []),
    id3TextFrame("TALB", tags.album),
    ...(tags.genres?.length
      ? [id3TextFrame("TCON", tags.genres.join("\0"))]
      : []),
    ...(tags.date ? [id3TextFrame("TDRC", tags.date)] : []),
    ...(tags.podcast ? [id3TextFrame("PCST", "")] : []),
    ...(tags.releaseTypes?.length
      ? [
          id3Frame(
            "TXXX",
            Buffer.concat([
              Buffer.from([3]),
              Buffer.from("MusicBrainz Album Type", "utf8"),
              Buffer.from([0]),
              Buffer.from(tags.releaseTypes.join("\0"), "utf8"),
            ]),
          ),
        ]
      : []),
    id3TextFrame("TRCK", String(tags.trackNumber)),
    id3TextFrame("TPOS", String(tags.discNumber)),
  ];
  if (tags.cover) {
    frameBuffers.push(
      id3Frame(
        "APIC",
        Buffer.concat([
          Buffer.from([0]),
          Buffer.from(tags.cover.mimeType, "ascii"),
          Buffer.from([0, 3]),
          Buffer.from([0]),
          tags.cover.data,
        ]),
      ),
    );
  }
  const frames = Buffer.concat(frameBuffers);
  const id3 = Buffer.concat([
    Buffer.from("ID3", "ascii"),
    Buffer.from([4, 0, 0]),
    synchsafeInteger(frames.length),
    frames,
  ]);
  const audioFrame = Buffer.alloc(417);
  Buffer.from([0xff, 0xfb, 0x90, 0x64]).copy(audioFrame);
  return Buffer.concat([id3, audioFrame]);
}

function taskDetailNumber(task: TaskResponse, key: string): number {
  return Number(
    task.details.find((detail) => detail.key === key)?.value ?? "0",
  );
}

function taskResult(
  scan: TaskResponse,
  metadata: TaskResponse | null,
  artwork: TaskResponse | null = null,
  catalog: TaskResponse | null = null,
) {
  return {
    id: scan.id,
    status: scan.status,
    connectorId: scan.connector?.id ?? null,
    connectorName: scan.connector?.name ?? null,
    discoveredCount: taskDetailNumber(scan, "progress.total"),
    createdCount: taskDetailNumber(scan, "files.created"),
    updatedCount: taskDetailNumber(scan, "files.updated"),
    unchangedCount: taskDetailNumber(scan, "files.unchanged"),
    errorCount: taskDetailNumber(scan, "files.failed"),
    unavailableCount: taskDetailNumber(scan, "files.unavailable"),
    metadataStatus: metadata?.status ?? "skipped",
    metadataTotalCount: metadata
      ? taskDetailNumber(metadata, "metadata.tracks")
      : 0,
    metadataProcessedCount: metadata
      ? taskDetailNumber(metadata, "metadata.tracks.processed")
      : 0,
    metadataMatchedCount: metadata
      ? taskDetailNumber(metadata, "metadata.matched")
      : 0,
    metadataUnmatchedCount: metadata
      ? taskDetailNumber(metadata, "metadata.unmatched")
      : 0,
    metadataErrorCount: metadata
      ? taskDetailNumber(metadata, "metadata.failed")
      : 0,
    metadataFailureMessage: metadata?.failureMessage ?? null,
    catalogStatus: catalog?.status ?? "skipped",
    catalogProcessedCount: catalog
      ? taskDetailNumber(catalog, "tracks.processed")
      : 0,
    artworkStatus: artwork?.status ?? "skipped",
    artworkRetrievedCount: artwork
      ? taskDetailNumber(artwork, "artwork.retrieved")
      : 0,
    artworkMissingCount: artwork
      ? taskDetailNumber(artwork, "artwork.missing")
      : 0,
    artworkErrorCount: artwork
      ? taskDetailNumber(artwork, "artwork.failed")
      : 0,
    failureMessage: scan.failureMessage,
    createdAt: scan.createdAt,
    startedAt: scan.startedAt,
    completedAt: scan.completedAt,
    metadataTaskId: metadata?.id ?? null,
    catalogTaskId: catalog?.id ?? null,
    artworkTaskId: artwork?.id ?? null,
    scan,
    metadata,
    catalog,
    artwork,
  };
}

export async function waitForTask(
  context: TestContext,
  taskId: string,
): Promise<TaskResponse> {
  for (let attempt = 0; attempt < 3_000; attempt += 1) {
    const response = await context.app.inject({
      method: "GET",
      url: `/api/tasks/${taskId}`,
      headers: context.authorization,
    });
    const task = response.json<TaskResponse>();
    if (
      ["completed", "failed", "interrupted", "stopped"].includes(task.status)
    ) {
      return task;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Task did not finish in time");
}

export async function waitForScan(
  context: TestContext,
  scanId: string,
): Promise<Record<string, unknown>> {
  const scan = await waitForTask(context, scanId);
  if (scan.kind !== "library_scan") return taskResult(scan, scan);
  if (scan.status !== "completed") return taskResult(scan, null);

  let metadata: TaskResponse | null = null;
  const metadataChild = await context.database.orm.public.Task.where({
    parentTaskId: scan.id,
    kind: "metadata_enrichment",
  }).first();
  if (metadataChild) {
    metadata = await waitForTask(context, metadataChild.id);
  }
  const duplicateChild = await context.database.orm.public.Task.where({
    parentTaskId: scan.id,
    kind: "media_match",
  }).first();
  if (duplicateChild) {
    await waitForTask(context, duplicateChild.id);
  }
  let catalog: TaskResponse | null = null;
  const catalogChild = await context.database.orm.public.Task.where({
    parentTaskId: scan.id,
    kind: "catalog_projection",
  }).first();
  if (catalogChild) {
    catalog = await waitForTask(context, catalogChild.id);
  }
  let artwork: TaskResponse | null = null;
  const artworkChild = await context.database.orm.public.Task.where({
    parentTaskId: scan.id,
    kind: "artwork_fetch",
  }).first();
  if (artworkChild) {
    artwork = await waitForTask(context, artworkChild.id);
  }
  return taskResult(scan, metadata, artwork, catalog);
}

export async function startScan(
  context: TestContext,
): Promise<Record<string, unknown>> {
  const response = await context.app.inject({
    method: "POST",
    url: "/api/library/scans",
    headers: context.authorization,
  });
  if (response.statusCode !== 202) throw new Error(response.body);
  return waitForScan(context, response.json<{ id: string }>().id);
}
