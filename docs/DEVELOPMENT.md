# Peridot development reference

## Toolchain

Use Node 24.22.3 and pnpm 12.23.0. Node 24.19.0 or newer within Node 24 is
supported; earlier Node 24 releases contain an upstream ESM-to-CommonJS parser
crash. The project pins its preferred Node runtime through pnpm and commits
`pnpm-lock.yaml`.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Husky installs the repository Git hooks during `pnpm install`. The `pre-commit`
hook runs `npm run version:sync`, formats the repository, and stages the
version-synchronized manifests. The `commit-msg` hook validates the message
with Commitlint.

Development web runs at http://localhost:17430. Nuxt proxies API traffic to a
private Fastify listener on port 17431. A built deployment serves the web
application, API, audio, and realtime traffic from one listener on port 17430.

Set `DATABASE_URL` or `MUSIC_LIBRARY_PATH` to override the development database
or default folder source.

## Sentry configuration

Sentry is optional for local source builds. Published server images include the
owner's configured server DSN and need no deployment-time Sentry variable.

- `SENTRY_DSN`: server-side DSN passed from the CI repository secret into the
  published runtime image. A Sentry DSN is an event-ingestion identifier rather
  than an authentication credential, but it remains extractable from the public
  image. Local source runs can explicitly set it in their process environment.
- `NUXT_PUBLIC_SENTRY_DSN`: public browser DSN. It is read when the web,
  desktop, and Android web bundles are generated.
- `SENTRY_AUTH_TOKEN`: build-only organization token used to upload browser
  source maps. Do not expose it to application runtime code or commit it.

The GitHub Actions workflow reads `SENTRY_DSN`,
`NUXT_PUBLIC_SENTRY_DSN`, and `SENTRY_AUTH_TOKEN` from repository secrets on
pushes. It verifies that the server DSN is configured before publishing images
and passes it into the final Docker runtime environment. Docker Compose does not
require or override `SENTRY_DSN`; a container operator can still provide an
explicit runtime override when needed.

The migration entrypoint initializes Sentry before database access. Fatal
database migration, runtime configuration, and server startup failures are
captured with `component`, `operation`, and process fields, then flushed for up
to two seconds before the process exits. The same failures are appended as
structured JSON records to `peridot.log` beside `DATABASE_URL`; this preserves
the error chain and stack even when Sentry is disabled.

Thrown Fastify errors and handled HTTP 5xx responses create Sentry issues.
Terminal background task failures are also sent as handled Sentry issues. Only
error and fatal Pino logs are forwarded to Sentry Logs; warning-level logs remain
local because they can contain owner-visible one-time recovery tokens. Fastify
logs redact authorization, cookie, password, API key, credential, and token
fields. Administrator log entries include the error type, message, code,
request ID, while the raw `peridot.log` records retain full stacks.

Development tracing samples every span. Production traces and non-error Session
Replays sample at 10%, while error-triggered replays and all Session Replay text
and media masking remain enabled.

## Structure

- `apps/web`: Nuxt 4 SPA/PWA client and TanStack Query cache.
- `apps/server`: authenticated Fastify API, SQLite storage, scans, playback, and
  realtime updates.
- `apps/desktop`: Tauri 2 shell around the generated web client.
- `apps/android`: Capacitor application with native Media3 playback.
- `packages/contracts`: shared API types.
- `packages/ui`: theme tokens and shadcn-vue components.
- `packages/player`: shared playback contracts.
- `packages/config`: shared TypeScript configuration.
- `apps/server/src/connectors.ts`: compile-time capability and role registry for
  trusted built-in connectors.
- `apps/server/src/connector-instance-discovery.ts`: shared bounded network
  scanning, connector probes, and result deduplication.
- `apps/server/src/source-integrations.ts`: library-source scan, artwork, and
  playback capability adapter used by the connector runtime.
- `apps/server/src/jellyfin`: Jellyfin discovery, scan, artwork, and playback.

## Connectors

Peridot has one compile-time `ConnectorRegistry`. Connectors are trusted code
shipped with Peridot and are resolved by role:

- Library sources: folders and Jellyfin.
- Release indexers: Torznab.
- Download clients: qBittorrent.
- Metadata providers: MusicBrainz and Discogs.
- Playlist accounts: schema and capability contract only until an adapter is
  registered.
- Playlist imports: Spotify Exportify CSV and ZIP exports.

Role-specific capabilities keep settings and runtime behavior focused. Library
sources implement discovery, validation, scans, artwork, and audio access.
Release indexers implement release search. Download clients implement transfer
management. Metadata providers implement lookup and validation. Playlist
accounts implement remote playlist listing, reading, and synchronization input.
Playlist imports parse user-selected files without provider credentials or
network access.
Connectors that can identify their service on a network may also expose instance
discovery. This capability records default ports and an unauthenticated service
probe; the shared server engine owns host enumeration and protocol probing.

Registering a trusted connector requires a server implementation, registration
in `buildApp`, the public response contract when it is supported, and a matching
settings form. Do not load connector code from users or remote services.
Credentials are encrypted with the credential purpose for their role and never
returned to browser code or task payloads.

The settings sidebar lists Library sources, Release indexers, Download clients,
and Metadata providers directly under Administration. There is no Connectors
parent category or heading. Playlist account pages stay hidden until a
playlist-capable production adapter is registered. Settings → Library exposes
the Spotify file-import source to every signed-in user.

## Media and copies

`Media` is the stable catalog identity used by search, likes, play history,
playlists, queues, artwork selection, and offline references. A media item can
have multiple source-backed `MediaCopy` rows. Copy rows own the source identity,
path or external ID, embedded metadata, MIME type, bitrate, lossless state, file
size, recording identities, availability, artwork source, and scan metadata.
Both rows store administrator overrides in `manualOverrides`. Automatic writers
must use the shared override helpers so edited values survive rescans while the
latest source value remains available for reset.

Automatic matching uses MusicBrainz recording IDs, ISRCs, and AcoustIDs first.
The conservative fallback requires normalized title, artist set, duration within
one second, and collection identity for audiobooks and podcasts. The oldest
canonical `Media` ID wins a merge, and `MediaAlias` redirects stale IDs.

Playback ranks available copies by lossless state, bitrate, file size, metadata
completeness, library-source order, import time, and copy ID. Removing a library
source only makes its copies unavailable. Media remains available while another
copy can serve it.

## Scans and playback

Adding a folder or Jellyfin library source queues its source-scoped scan. A
successful scan queues metadata matching and duplicate-copy matching for the
same source. Library-source scans can run independently or together and share
the durable task queue.
Failed executor runs automatically return to the queue up to two times before
the task becomes terminally failed.

Discovery and catalog projection share one committed-media boundary. Folder
discovery streams bounded file batches while later directories are still being
enumerated. Path writes and remote pages accumulate changed media, and the
catalog materializes once for each 500 unique media IDs or the final partial
batch. Each successful batch atomically updates `CatalogMedia`, album and artist
summaries, links, search terms, and projection-pending state before publishing
one catalog revision. Albums, artists, and search therefore become available
while the scan is still running.

Jellyfin requests `Audio` and `AudioBook` items in pages of 500. Core commits at
most 100 records per transaction and materializes the complete page before
requesting the next page. Jellyfin IDs and ETags provide stable identity and
change detection. Unique cover images referenced by each page are fetched in
parallel with bounded concurrency and attached before their MediaCopies commit.
Failed cover fetches do not fail the scan; the existing artwork job retries them
afterward.

Folder progress remains indeterminate until enumeration completes. Successfully
materialized batches remain browsable if later traversal fails. A full catalog
projection task runs only as a recovery fallback when media remain pending after
all discovery work, so a normal successful scan does not perform a redundant
full pass.

Playback and byte-range requests are proxied through Peridot while the Jellyfin
API key remains server-side. Peridot tries ranked copies before sending response
headers. If a stream fails after headers, the copy is marked unavailable and the
client can retry the same byte range against the next ranked copy. Artwork uses
the same connector boundary and a deduplicated WebP cache.

Removing a library source stops its tasks, retains a hidden source tombstone, and
marks only that source's copies unavailable. Media and catalog projections stay
available while any other copy remains playable. Likes, playlists, play events,
playlist entries, catalog artwork, and offline copies are retained. Library
source configuration and encrypted credentials are cleared, and queued artwork
jobs are removed. Normal catalog queries exclude media with no available copy;
personal surfaces can request unavailable media explicitly.

When connected, the client resolves saved offline Media IDs and moves stored
audio and manifests to current canonical IDs. Android may queue unavailable
media when its device-local audio file exists.

## API summary

Administrators create library sources with `POST /api/admin/library-sources`.
Jellyfin uses:

```json
{
  "kind": "jellyfin",
  "url": "http://jellyfin.local:8096",
  "apiKey": "server-only-secret",
  "libraryId": "music-library-id",
  "collectionType": "music"
}
```

Libraries are discovered with
`POST /api/admin/source-integrations/jellyfin/discover`:

```json
{
  "configuration": { "url": "http://jellyfin.local:8096" },
  "credentials": { "apiKey": "server-only-secret" }
}
```

Connector instances are discovered with
`POST /api/admin/connectors/:kind/discover-instances`. An empty body searches
the local networks visible to the Peridot server. An optional address hint
limits the scan to one host. A scheme-qualified URL without a port uses the
standard port for each protocol (`443` for HTTPS and `80` for HTTP).
Scheme-less hosts use the connector's advertised ports, and explicit ports are
preserved:

```json
{
  "address": "192.168.1.5"
}
```

The response contains only verified, credential-free instance descriptors:

```json
{
  "items": [
    {
      "kind": "jellyfin",
      "id": "server-id",
      "label": "Living room",
      "url": "https://192.168.1.5:8096",
      "version": "10.10.0"
    }
  ],
  "scannedSubnets": []
}
```

Jellyfin uses port `8096` for scheme-less host hints, probes HTTPS before HTTP,
and accepts only the `Jellyfin Server` public-info signature. The Add source
form must use the selected scanner URL for library discovery and source
creation; typed addresses are scan hints. Docker bridge networking can hide the
host LAN, so entering the Jellyfin host address directly is the reliable
container path.

qBittorrent uses port `8080` and accepts only the official Web UI metadata or the
older localized title and bundled Web UI asset. Download clients must use a
scanner-selected URL for saving. Connection testing can probe the currently
typed address directly, including scheme-less HTTP addresses, without
persisting it. Existing saved clients remain editable until their URL changes.
The same host-hint behavior applies when Docker cannot infer the host LAN.

Library sources use `POST /api/admin/library-sources/:id/scans`. Administrators can
cancel tasks with `POST /api/admin/tasks/:id/cancel`. Queued tasks are removed;
running tasks stop and remain in terminal history. Library-source reordering and
removal use the `/api/admin/library-sources` routes.

Connector discovery and descriptors use `GET /api/admin/connectors`.
Release indexers, download clients, and metadata providers have separate
`/api/admin/release-indexers`, `/api/admin/download-clients`, and
`/api/admin/metadata-providers` routes.

Spotify exports use the current user's
`/api/playlist-imports/spotify` routes. `POST` accepts multipart field `file`
with one CSV or ZIP. `GET` returns every imported playlist and its visibility,
sync setting, and track counts. `PATCH /playlists/:playlistId` updates visibility
or `syncWithLikes`; `DELETE /playlists/:playlistId` removes one imported playlist
and `DELETE` without a playlist removes the complete import. Uploads are capped
at 10 MiB, 50 MiB uncompressed, 200 CSV files, 25,000 tracks total, and 10,000
tracks per playlist. The server parses the files, matches local tracks by ISRC or
conservative title, artist, and duration criteria, and never contacts Spotify.

Media catalog routes use `/api/media`, `/api/media/:id`,
`POST /api/media/resolve`, and `/api/media/:id/audio`. Likes and play history
also use Media IDs. The removed `/api/tracks`, `/api/torznab`, and
`/api/admin/sources` surfaces have no compatibility aliases.

Persisted playlist playback starts use `POST /api/playlists/:id/plays`.
`GET /api/quick-picks` combines those owner-scoped events with track-derived
track and album scores, and returns resolved playlist summaries as a third
quick-pick item kind. Automatic playlists are represented by their fixed Home
cards and do not create playlist play events.

Every signed-in user can read the sanitized platform overview at
`GET /api/overview`. It returns library-source names, safe address labels,
available file counts, live `online`, `offline`, or `unknown` checks, and
metadata-provider names with `online`, `unknown`, or `disabled` state. It also
returns available album, podcast, and audiobook counts plus the signed-in user's
visible playlist count. The route never returns source configuration,
credentials, full paths, or remote URLs beyond their host label.
Metadata-provider cards intentionally omit address and count details.

Discover uses `GET /api/search/external?query=...` and returns result items plus
per-connector statuses. Imports use `POST /api/release-imports` and
`GET /api/release-imports/:taskId`.

## Web application

The Nuxt application is a client-rendered SPA/PWA with a persistent settings
area, sidebar, main content surface, and fixed bottom player. Authenticated server
state is cached with TanStack Query and persisted per server and user in
IndexedDB.

The selected media item, active queue, shuffle state, and playback position are
persisted in browser-local storage per server and user. Reloads restore the
snapshot with playback paused. There is no server queue endpoint or database
queue state; playback state is not synchronized across devices.

Offline audio and download-task state are persisted separately from query cache.
All offline-save controls enqueue a device task; the shared worker resolves the
current catalog target, skips existing copies, and downloads one media item at a time.
Tasks resume from IndexedDB after reload and surface alongside server work in
Settings → Tasks.

User preferences use `GET /api/users/me/preferences`,
`PUT /api/users/me/preferences`, and
`POST /api/users/me/preferences/initialize` for one-time account initialization.
The client verifies preferences after authentication before starting automatic
liked-title downloads. Uninitialized accounts use the disabled default and do not
import legacy browser-local values.

Settings → Library includes a per-user Spotify export import. The single
top-right import action opens the browser file picker directly. Imported
playlists are read-only in the regular playlist view, and their visibility
switches affect playlist lists, search, Home, overview counts, direct detail
access, and Android Auto. Their detail label includes the Spotify source icon
with an “Imported from Spotify” tooltip, and the Exportify link opens in a new
tab. Each imported playlist also has a three-dot action menu. `Sync with my
likes` persists per playlist, adds every current and subsequently imported entry
to Liked tracks, and stops adding entries when disabled without removing
existing likes. A focusable heart hint beside the playlist title appears while
like sync is enabled. The destructive `Delete` action removes only that imported
playlist; the source-level destructive `Remove import` button remains below the
playlist list and deletes every Spotify import.
Unmatched artist and album links use a `source=spotify` route marker to render
available zero-track placeholders until an exact local catalog match appears.

The shared UI uses standard Tailwind utilities, shadcn-vue variants, theme tokens,
and bundled Basil Iconify SVG data. Do not add component CSS, inline visual
styles, arbitrary Tailwind values, or local theme overrides.

The account avatar opens Settings → Overview. The page uses `@xyflow/vue` for a
read-only connection graph with Peridot centered, a library-source subflow on
the left, a metadata-provider subflow on the right, and a download-client
subflow below. Release indexers form a bottom-right subflow. Library sources and
metadata providers link to Peridot. A download client links to its configured
Destination source for every active source kind, including folders and Jellyfin.
A release indexer links to its configured download client. A destinationless
client or an indexer without a client falls back to its direct Peridot
relationship. Every link is animated while the subflow is only a visual
background group. Panning and scroll/pinch zoom remain available while node,
link, and connection editing stay disabled. The page polls
`/api/overview` while open. Keep graph cards to basic connection information and
do not expose administrator configuration on this screen. Double-clicking a
card routes to the matching Server or connector settings page; subflow
backgrounds remain non-interactive.

The overview response includes `destinationSourceId` and `downloadClientId`
solely to resolve those configured graph links. These IDs refer to existing
overview cards and never expose connector configuration or credentials.

Render catalog artists through `ArtistLink` or `TrackArtistLinks`, and catalog
albums through `AlbumLink`, so navigation and right-click menu behavior remain
consistent across cards, tables, dialogs, the queue, and both player layouts.

### Medias manager

Administrators manage all `Media` and `MediaCopy` records at
`/settings/medias`. `GET`, `POST`, and `PATCH /api/admin/medias` plus the
copy-scoped routes provide filtered numbered pages, full-row metadata, and
per-field updates. Field reset routes remove a manual override and restore its
latest source value.

The page is full-bleed within the settings content area. Search and advanced
filters remain above the table, pagination remains below it, and the datatable
owns both vertical and horizontal scrolling. Files on disk are never changed by
this manager.

## Desktop and Android

The Tauri desktop shell embeds the generated web client and supports signed
update artifacts. The Android application packages the same client with
Capacitor and a native Media3 service for background playback and Android Auto.

### Desktop packaging

`pnpm desktop:build` builds the current platform's Tauri installer. Windows uses
only NSIS and writes
`apps/desktop/src-tauri/target/release/bundle/nsis/Peridot_<version>_x64-setup.exe`.
Local packaging omits updater signatures because the private key is available
only to the release workflow. The release workflow uses the signed updater
configuration and publishes the resulting NSIS installer and `.exe.sig`.
Use `pnpm --filter @peridot/desktop package` for a raw executable without a
installer. Desktop channel releases upload the NSIS installer and updater
signature with the other platform artifacts.

### Android Auto

`PeridotPlaybackService` publishes Liked tracks, Albums, Playlists, Artists, and
the current Queue through `MediaLibraryService`. Android Auto is online-only:
the user must first sign in to the phone app, and the service reads the existing
encrypted session rather than exposing credentials to car clients. Catalog
responses are cached per server and user and are not an offline library.

Liked tracks uses the automatic liked playlist endpoint. Albums, playlists, and
artists are browsable and playable as complete collections. Collections replace
the player queue and start at the selected track; selecting Play on a collection
starts at its first playable track. Playlists are fully paged and the automatic
liked playlist is omitted from the Playlists tab.

Directly installed APKs require Android Auto developer mode and the Android Auto
setting that permits unknown sources. Use the Desktop Head Unit for development
testing. Root-tab count is controlled by the head unit; Peridot advertises every
surface it supports even when a particular vehicle hides lower-priority tabs.

`pnpm android:auto` launches or reuses an available Android emulator, waits for
Android boot, forwards the configured DHU port, and starts the Desktop Head Unit.
If a connected physical device has full Android Auto, the launcher prefers it
over stub emulator images; pass `--avd` to force an emulator. Set `PERIDOT_AVD`
when multiple AVDs are installed. `PERIDOT_DHU_PORT` overrides the default port
`5277`, and `PERIDOT_AVD_BOOT_TIMEOUT_MS` changes the boot timeout from its
default of three minutes. The launcher warns when the selected device has only
the Android Auto stub package.

## Verification

```sh
pnpm format:check
pnpm version:check
pnpm lint
pnpm typecheck
pnpm test
pnpm db:validate
pnpm build
```

Server tests prepare an isolated database from the committed migration graph.
The local development database may be rebuilt when a destructive schema change
is explicitly accepted.

This pre-release schema reset has one baseline migration. Existing databases
from the Track/Source schema are unsupported. Startup fails with an actionable
error instead of deleting or recreating them. Back up the SQLite database,
remove it manually, and restart to initialize the Media/connector schema.

## Database workflow

The current Prisma contract is `apps/server/src/prisma/contract.prisma`.
Generated contract artifacts are emitted beside it and must not be edited by
hand.

```sh
pnpm db:generate
pnpm db:check
pnpm db:migrate
pnpm db:migration:plan --name <snake_slug>
pnpm db:migration:check
```

Review destructive operations before applying them. When data preservation is
required, add an explicit transform in the rendered migration source and
self-emit it before applying the migration.

`pnpm db:check` runs SQLite's `quick_check`; pass `-- --full` to run
`integrity_check`. `pnpm db:recover` creates a separate recovered database only
when the source fails `quick_check`. It copies readable table rows, recreates
the schema and indexes without traversing a malformed index, requires a full
integrity check on the result, and leaves the source untouched. Use
`-- --output <path>` to choose a different recovery file.

With the server stopped, `pnpm db:recover -- --replace` archives the source
database and its `-wal`, `-shm`, and `-journal` sidecars in the adjacent
`backups` directory before installing the verified recovery. Recovery requires
free disk space for a second database. If any application table cannot be read,
the command fails without replacing or deleting the original. `pnpm db:vacuum`
refuses malformed databases so it cannot hide the need for recovery.

Startup runs `quick_check` before migration status and again after applying
migrations. Set `PERIDOT_DB_INTEGRITY_CHECK=full` for `integrity_check`, or
`off` to bypass the check during deliberate diagnosis. The production image
allows 120 seconds for initial health and the Compose service allows 45 seconds
for graceful shutdown.

Image pulls do not modify the database volume. Container replacement does, so
every deployment controller must send `SIGTERM` and allow at least 45 seconds
before `SIGKILL`. This repository's Compose file sets `stop_grace_period: 45s`;
Coolify and other controllers that generate their own Compose file must set the
same service option. Docker's default 10-second timeout is insufficient when a
large scan is active.

SQLite continuity is scoped to the complete `peridot.db`, `peridot.db-wal`,
`peridot.db-shm`, and `peridot.db-journal` set. A backup snapshot is a standalone
database; when restoring one, remove or archive every sidecar belonging to the
current database before opening the snapshot. Never run two writable Peridot
instances against the same data directory or place that directory on a network
filesystem. Use local persistent storage with reliable `fsync` behavior.

The server explicitly configures WAL mode, `synchronous=FULL`, full-sync
checkpoints, a 15-second busy timeout, cell-size checking, and a bounded WAL.
Owned database connections checkpoint with `TRUNCATE` after tasks stop during a
graceful shutdown.

### Discover and release imports

In Settings → Release indexers, add a Torznab feed and optional display name and
API key from a modal dialog matching the other connector settings. Saving
validates the URL, credential shape, and download settings without contacting
the feed, so an unavailable indexer can be configured in advance. New feeds
default to generic Torznab search with audio category `3000`.

Test connection performs the capabilities request against the currently entered
URL and API key. Testing a saved indexer with a blank API key reuses its stored
credential. Success reports the advertised audio-category count; failure remains
visible in the dialog and does not prevent saving. The authenticated endpoint is
`POST /api/admin/release-indexers/test`. Repeat either flow for additional
indexers.

Under Settings → Download clients, choose qBittorrent. The form scans port
`8080` automatically and places the scan controls and verified Web UI list
first, directly below the dialog title. Enter a host or URL to scan one
directly, choose a discovered instance to prefill the client fields, then choose
an authentication method. The display name defaults to qBittorrent and remains
editable. Enter the Web UI username and password or an API key from qBittorrent
5.2+ (Preferences → Web UI → API Key), then choose the client's Destination
source and save. Discovery and live connection checks are optional. Saving
validates the URL, credentials shape, and active library source without
contacting qBittorrent, so an unreachable client can be configured ahead of the
service. The authenticated test endpoint remains available for explicit checks.
The Destination source listbox displays each folder or Jellyfin source with its
matching icon in both the selected value and the available options.
Repeat for additional instances. Saved rows lead with the bundled qBittorrent
icon, use a cog-icon edit action, and keep removal in the row's three-dot action
menu behind a confirmation dialog because it is destructive.

Saved release-indexer rows use the same toolbar and row-action pattern: the add
action includes the shared plus icon, Configure is a cog-icon button, and
destructive removal is available only from the row's three-dot menu after an
explicit confirmation.

Select a download client in each indexer's settings and choose the qBittorrent
category and additional tags. The client owns its Destination source. Every
active library source is available, including folder and Jellyfin sources, and
every indexer using that client shares its destination. Category save paths use
automatic torrent management. The Destination source must map to the client's
completed directory. For manual paths, enter the qBittorrent-side path when the
services mount the directory differently. A Jellyfin destination is scanned
through Jellyfin after the download completes. Keep incomplete downloads outside
that directory.

Discover is the external-search surface. Torznab is the only live external
search connector in this milestone. Release IDs are opaque and scoped to their
indexer. Search reports one status per connector and keeps successful results
when another connector fails.

Release imports create owner-scoped `release_import` tasks. While the torrent is
in qBittorrent, the task has `waiting` status and reports transfer progress.
Once complete, Peridot stores the completed audio paths in the task payload and
scans only those files. Import tasks do not recursively scan the folder or mark
unseen media unavailable, and their metadata child task is limited to the
imported Media IDs. Use a normal library-source rescan when the complete folder
must be reconciled. Cancelling the task leaves the torrent and files untouched.

### Client storage reset

The web client bumps its query cache, player state, download-task storage, and
offline-manifest generations. On first launch it clears legacy metadata while
retaining `peridot-offline-audio-v1`. Android uses `files/offline-v2` for new
manifests and audio while leaving `files/offline` untouched.

Settings → Library does not expose a legacy audio cleanup action. Retained web
and Android legacy audio is left untouched.
