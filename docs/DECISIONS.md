# Peridot decisions

## 2026-11-30: Mobile content uses pull-to-refresh

The main application and normal Settings content panes use one shared mobile
pull-to-refresh surface. A gesture starts only below the `md` breakpoint when
the active pane is at its top, the touch starts outside form controls and
nested scroll areas, and the first 8 px confirms a dominant downward axis.
Horizontal, upward, and nested-scroll gestures keep their native behavior.

The content follows the pull up to 96 px and the Peridot spinner appears over
the revealed header space. Releasing at 70 px or more refreshes once; releasing
earlier or cancelling a touch settles back without fetching. The spinner remains
visible until the refresh promise settles, duplicate pulls are ignored while it
runs, and reduced-motion users receive the existing static brand fallback.

Pages refresh all mounted TanStack queries by default. A page can register a
narrower handler when it owns non-query state; Library refreshes its account
preference and Spotify import, Tasks refreshes its server and device task data,
and Release indexers refreshes its local list. Settings Medias and Overview are
excluded because their inner table and graph own specialized scrolling and
gesture behavior.

Continuous pull positioning uses a runtime transform and opacity-safe theme
styling only while the finger is down. This extends the existing narrow gesture
exception to the no-inline-style rule; all static presentation remains standard
Tailwind utilities and shared semantic tokens.

## 2026-11-29: Spotify like sync uses exported Added At timestamps

Imported Spotify playlist items retain their `Added At` value. When like sync
creates a new `MediaLike`, that timestamp becomes the like time so Liked tracks
uses its existing newest-like-first order to reflect Spotify's playlist addition
order. If multiple Spotify entries map to one media item, the latest valid Added
At value is used. Existing likes for playlist entries are updated to valid Added
At values on later syncs so re-imports correct the order without removing and
recreating likes.

Missing or invalid Added At values fall back to the normal sync time for new
likes. Existing likes remain unchanged when the export has no usable timestamp.

## 2026-11-29: PostgreSQL replaces SQLite for server state

Server state uses Prisma 8 with PostgreSQL 17. Defaults are
`POSTGRES_DB=peridotdb`, `POSTGRES_USER=peridot`, and
`POSTGRES_PASSWORD=peridotpassword`; `DATABASE_URL` overrides them. Existing
SQLite data is not migrated, and SQLite recovery commands are removed.

## 2026-11-29: Playlist reads do not materialize database writes

Playlist list and detail requests resolve external references with
provider-scoped batch reads and return snapshot-only entries when no media draft
exists. They never create placeholder media while serving a response. Drafts
are created by the explicit add, import, and synchronization paths that own
those writes.

This keeps playlist reads usable during library scans and catalog projection.
The previous lazy repair performed thousands of reads followed by writes,
which could fail with `database is locked` when a long-running writer shared the
SQLite database. Snapshot-only legacy rows remain readable and expose their
title, artists, album, and external reference; re-adding or re-importing the
entry creates the media draft through the normal write path.

## 2026-11-29: Spotify imports can sync with likes or be removed individually

Each imported Spotify playlist has a three-dot action menu with a persistent
`Sync with my likes` checkbox and a destructive `Delete` action. The sync flag is
stored on `PlaylistLink`, so it survives re-imports and server restarts. Enabling
it adds every current playlist entry's stable `Media` ID to the signed-in user's
likes, including unavailable Spotify snapshot drafts, and later re-imports add
new entries while the flag remains enabled.

Turning sync off stops future additions but keeps existing likes. Deleting one
imported playlist removes only that playlist and its link/items; track likes
created through sync remain in Liked tracks. The full import removal action
remains available at the Spotify source level. All mutations stay owner-scoped
and use the same per-user import lock as uploads.

`DELETE /api/playlist-imports/spotify/playlists/:playlistId` removes one imported
playlist, while `PATCH` accepts `enabled` for visibility or `syncWithLikes` for
the like sync flag. The Settings row keeps the existing visibility switch and
moves these new per-playlist actions into its action menu.

## 2026-11-29: Initial content loads use layout-shaped skeletons

Route and panel initial loads use the shared motion-safe `Skeleton` primitive
through card-grid, list, detail, table, and graph placeholder layouts. The
placeholder shapes match the content being resolved, while loading labels remain
available to assistive technology as status text instead of visible spinner
copy. Cards and list rows keep their normal responsive layout and use shared
theme tokens and standard Tailwind utilities.

Spinners remain appropriate for explicit actions, pagination, background
refresh, catalog indexing, and the full-application splash. Empty and error
states retain their existing visible copy and recovery actions.

## 2026-11-29: Release indexers use origin favicons with a globe fallback

Release indexers use `<indexer-origin>/favicon.ico` in Settings, Discover
results, and overview cards. The server derives a sanitized origin-only URL so
feed paths, query parameters, and URL credentials are not sent to browser code.
The browser requests the favicon directly with no referrer.

Settings and overview cards keep the bundled Basil globe visible until the
favicon loads and use that globe when the URL is unavailable, invalid, blocked,
or returns an error. Discover results place the same indicator at the start of
the metadata line, show the indexer name until the favicon loads, and retain
that text label whenever the favicon is unavailable. There is no separate source
indicator on the right side of a Discover row. Favicon discovery beyond the
conventional root `favicon.ico` path is not attempted.

## 2026-11-29: Playlist starts feed quick picks

Starting a persisted playlist records an owner-scoped `PlaylistPlayEvent`.
Quick-pick ranking applies the same seven-day decayed score to playlist starts
that it already applies to track and album activity, so the selected playlist
competes in the same eight-item mixed result rather than occupying a separate
home section.

Playlist quick picks use the shared catalog card and playlist context menu on
Home and the existing compact tile in the sidebar. Their play control resolves
the playlist through the normal playlist detail and offline availability path.
Automatic Liked tracks and Recently added playlists keep their fixed Home
entries and do not create events. Deleting a playlist cascades its playback
events; playlist history never exposes another user's activity.

## 2026-11-29: Unavailable playlist entries retain stable media actions

External playlist references receive a stable zero-copy `Media` draft when they
are imported, synchronized, added manually, or first read from an existing
playlist. The draft uses the external snapshot metadata but remains unavailable
and has no playable copy. Exact provider identity still replaces the draft with
the real catalog track when a source-backed match appears.

This gives every unavailable row the same track menu and identity used by
likes, playlist membership, context menus, and automatic liked tracks.
Unavailable media remains likable and addable to playlists; only actions that
require audio, including playback, queueing, offline storage, and direct
download, remain disabled.

If a row has no stable media target at all, its fallback menu says “No playable
file available.” Search opens Discover with the snapshot title. Unavailable
track titles and artwork use the shared 50% opacity treatment.

## 2026-11-29: Spotify exports are per-user playlist imports

Spotify support is a file-import playlist source rather than a playable library
source or a live Spotify API integration. Each signed-in user imports their own
Exportify CSV or ZIP from Settings → Library. The card has one top-right import
action that opens the browser file picker and imports the selected file
immediately; there is no persistent chooser row.

Imports reuse the existing playlist account, link, playlist, and item tables.
The normalized CSV filename is the playlist identity and its stem with
underscores replaced by spaces is the display title. A CSV updates one playlist;
a ZIP updates every included CSV. Re-import replaces membership for included
filenames, preserves existing playlist IDs and visibility, and keeps playlists
omitted from a later upload.

The server parses files without contacting Spotify or accepting credentials.
Limits are 10 MiB per upload, 50 MiB uncompressed, 200 CSV files, 25,000 tracks
total, and 10,000 tracks per playlist. Structural failures leave the previous
import unchanged. Invalid and duplicate track rows are skipped and counted.
Local matching uses ISRC first, then normalized title, artist credits, and
duration within one second. Unmatched rows retain Spotify snapshots.

Imported playlists are read-only. `PlaylistLink.enabled` controls visibility;
disabled playlists are absent from playlist lists, search, Home, overview counts,
direct detail routes, and Android Auto while remaining visible in Library
settings. Playlist detail shows the Spotify mark beside “Imported playlist” and
an “Imported from Spotify” tooltip on hover or keyboard focus. Semicolon-delimited
unmatched artist credits are split into separate artist references. Removing
the import deletes its linked playlists.

Unmatched Spotify artist and album links carry a `source=spotify` route marker.
Their pages synthesize an available zero-track placeholder until an exact local
catalog entry exists, then automatically use that entry. The marker keeps this
behavior separate from genuinely removed library entities, which continue to
render their unavailable state.

## 2026-11-29: SQLite corruption fails closed and shutdown checkpoints the WAL

Production opens SQLite with explicit WAL, full synchronous commits, full-sync
checkpoints, cell-size checking, and a bounded WAL. The migration entrypoint
runs `quick_check` before using an existing database and after applying pending
migrations. A corrupt database stops startup instead of allowing every
independent catalog query to fail with HTTP 500.

Request and task failures are inspected for SQLite corruption. Once corruption
is detected, the server closes cleanly, reports the original error, and exits
nonzero so the container cannot continue writing into a damaged file. During a
normal shutdown, all tasks and catalog work stop before the owned connection
runs `wal_checkpoint(TRUNCATE)` and closes. Compose allows 45 seconds for this
path.

Catalog shutdown marks the service as closing before waiting for background
work. A running backfill stops at the current track boundary and leaves the
projection version incomplete, so the next startup resumes it. Shutdown never
waits for a full 70,000-track backfill or records an unfinished projection as
complete.

Image downloads are separated from deployment recreation. Deployment
controllers must add at least a 45-second stop grace period; a generated
Coolify Compose file is not changed by the repository's own sample Compose.
The application still exits explicitly after `app.close()`, but the controller
must provide enough time for active scans and the final WAL checkpoint.

Restoring SQLite requires replacing the complete database generation. A `.db`
snapshot must never be paired with WAL, SHM, or journal files from a newer or
different database. Development guidance requires local persistent storage,
explicit sidecar cleanup, and only one writable Peridot instance per data
directory.

## 2026-11-29: SQLite recovery is explicit and preserves the malformed source

Peridot recovers malformed SQLite catalog files by copying readable table rows
into a separate database and rebuilding indexes from those rows. Replaying or
walking a corrupt index can fail again, while a table scan usually remains
readable when only index pages are damaged. The recovered file must pass a full
SQLite integrity check before replacement.

Recovery never runs automatically during startup. It creates a new database,
retains the original database and sidecars in `backups`, and replaces the live
file only when the operator supplies `--replace` with the server stopped. This
keeps a damaged catalog available for manual inspection and makes data mutation
an explicit administrative action. VACUUM and related maintenance refuse a
malformed database instead of treating corruption as ordinary free-space
cleanup.

## 2026-11-27: Logout navigation does not wait for cleanup

Profile logout clears the session cookies synchronously and starts navigation
to the login screen before revoking the server session or deleting query,
download-task, offline-audio, and artwork state. Cleanup continues in the
background because the SPA remains alive after the route change.

Server-session revocation uses the captured token and remains best-effort when
the server is unreachable. Device cleanup is also best-effort, so a slow or
failed deletion cannot leave the user waiting in the authenticated shell after
their credentials have already been cleared.

## 2026-11-27: Windows desktop releases use NSIS only

Windows Tauri builds target only NSIS. A Windows-specific Tauri configuration
overrides the cross-platform `all` default, while Linux and macOS retain their
native bundle targets. This removes MSI generation and avoids publishing two
Windows installers for the same application.

`pnpm desktop:build` creates a local NSIS installer through a local Tauri
configuration that disables updater artifact signing because the updater
private key exists only in the release environment. The release workflow keeps
the signed updater configuration, verifies exactly one `*-setup.exe` and one
`.exe.sig`, rejects an MSI, and uploads the NSIS installer and signature with
the other desktop release assets.

## 2026-11-27: Node 24.22.3 is the supported development runtime

Peridot pins Node 24.22.3 in CI and the production container. Node 24.14
introduced an upstream crash in the native CommonJS lexer used during
ESM-to-CommonJS resolution; the fix landed in Node 24.19.0. Tests can abort
probabilistically under concurrent module loading on the previous 24.15.0 pin,
even when every application assertion passes.

The package engine range requires `>=24.19.0 <25`, and CI reads the runtime from
one workflow-level version value so future Node updates are made once. Older
Node 24 releases remain unsupported until they are upgraded past the fix.

## 2026-11-29: Server Sentry DSN ships in published images

The owner requires published Peridot server images to report without any
deployment-time Sentry configuration. CI passes the `SENTRY_DSN` repository
secret into the final Docker runtime environment, and Compose no longer injects
an empty value that would disable it.

A Sentry DSN is an event-ingestion identifier rather than an authentication
credential, but it can be extracted from a public image and used to submit
events. Self-hosted deployments therefore report to the project owner's
`peridot-server` Sentry project by default. Local source runs and custom image
builds remain Sentry-disabled when the DSN is unset.

## 2026-11-27: Sentry is optional and configured by environment

Peridot uses separate `peridot-web` and `peridot-server` Sentry projects. The
browser SDK includes errors, tracing, masked Session Replay, and warning/error
console logs. The Fastify server includes exception instrumentation, explicit
handled-5xx issue reporting, request context, and error/fatal Pino logs. Handled
5xx issues are fingerprinted by method, route, and status so recurring failures
group predictably. User identity, cookies, headers, request bodies, query
parameters, database values, and stack-frame variables are excluded from
automatic collection.

`NUXT_PUBLIC_SENTRY_DSN` is embedded into browser builds because a Sentry DSN is
a public event-ingestion identifier. `SENTRY_AUTH_TOKEN` is available only to
the build for source-map upload. The original runtime-only server DSN decision
was superseded on 2026-11-29.

Development traces and session replays sample at 100%. Production traces and
non-error replays sample at 10%, while error-triggered replay sampling remains
100%. Leaving the DSN variables unset disables Sentry initialization.

## 2026-11-27: Fatal startup failures report outside Fastify

Database migrations run before the instrumented Fastify process. The migration
entrypoint now initializes Sentry itself, and both migration and server-start
failures explicitly capture the original exception before flushing and exiting.
This covers caught startup errors that neither Fastify error instrumentation nor
the uncaught-exception integration can observe.

Every fatal startup or migration failure also appends a structured record to
`peridot.log` beside the SQLite database. The record includes the operation,
process ID, serialized error chain, stack, and whether Sentry captured and
flushed an event. Logging must never suppress the original failure when Sentry
is disabled, capture fails, or the log file cannot be written.

Handled background task failures are reported as Sentry issues rather than
remaining file-only entries. Fastify/Pino logs redact authentication and
credential fields, preserving the existing rule that secrets never enter
browser responses or monitoring payloads. Warning-level Pino logs remain local
because they can contain intentionally owner-visible one-time recovery tokens.

## 2026-11-25: Android Auto exposes every supported browse surface

The Android prototype publishes Liked tracks, Albums, Playlists, Artists, and
the current playback Queue to Android Auto. Android Auto may show fewer root
tabs than Peridot declares, but the prototype does not discard supported
surfaces to satisfy a particular head-unit layout.

Liked tracks uses the automatic `/api/playlists/liked` response so membership
and ordering remain identical to the web and phone clients. The Playlists tab
loads every server page and excludes the automatic liked-tracks playlist to
avoid duplicating the dedicated tab. Albums and playlists are both browsable
and playable; choosing Play queues the complete collection, while selecting a
track queues its parent collection at that track.

Android Auto remains online-only and uses the encrypted session persisted by
the signed-in Capacitor app. It has no car-side login UI. Signed-out and expired
sessions return Media3's authentication-expired result, and the existing
Android Auto media notification and playback controls remain authoritative.
Successful catalog reads are cached for 60 seconds per server and user.

Peridot continues to distribute the Android APK directly rather than through
Google Play. A physical head unit therefore requires Android Auto developer
mode and permission to run apps from unknown sources; the Desktop Head Unit is
the supported development test path.

## 2026-11-26: Jellyfin release imports scan only completed target paths

Release-import tasks now pass their completed audio paths and creation time to
source-integration scans. Jellyfin limits `Items` requests with
`minDateLastSaved` and retains only items whose normalized `Path` ends with one
of those release-relative paths. Progress uses the number of unique target
files rather than Jellyfin's complete library count.

Jellyfin may expose a completed torrent after Peridot begins scanning. A
targeted import therefore repeats the filtered query for up to one minute.
Missing or unsupported target files remain errors and do not trigger a
full-library fallback.

## 2026-11-26: Recently added is a bounded canonical-track playlist

“Recently added” is the second virtual automatic playlist, with reserved ID
`recent` and public kind `recently-added`. It contains at most 50 available
music `Media` records ordered by canonical creation time, then ID for a stable
tie break. It is library-wide rather than personalized, and it does not require
a stored playlist or migration.

The ordering uses the canonical media creation time rather than the newest
`MediaCopy` time. Adding another source-backed file for a known recording
therefore does not move that recording to the top, and removing its last
available source removes it from the list. The playlist appears after Liked
tracks on Home and the Playlists screen without a sidebar shortcut.

The generated cover uses the shared `chart-1` light blue at 60% opacity so the
field stays visibly light across the dark-first surfaces, with an adaptive
foreground Basil `folder-plus-outline` icon.

## 2026-11-26: Determinate progress circles remain static

The shared `ProgressCircle` rotates only while its value is indeterminate.
Finite values, including zero, render a fixed arc at the current percentage and
continue to update the arc through the existing determinate transition. This
keeps downloads, task progress, and other measured work distinguishable from an
unknown-duration spinner.

## 2026-11-26: Legacy offline audio cleanup is not exposed in Settings

Settings → Library no longer presents the legacy offline audio cleanup card or
its removal action. The retained `peridot-offline-audio-v1` browser cache and
Android `files/offline` audio remain untouched, preserving any device-local
copies that may still be the only playable source for unavailable media.

This supersedes the Settings exposure described in the 2026-11-24 legacy audio
cleanup decision without changing the startup retention behavior.

## 2026-11-26: Connector URL hints honor standard web ports

An address hint with an explicit HTTP or HTTPS scheme and no port now probes the
standard port for each protocol: `443` for HTTPS and `80` for HTTP. This lets a
reverse-proxied service be discovered from its ordinary public URL without
requiring an otherwise redundant explicit `:443` or `:80`.

Scheme-less hosts continue to probe each connector's advertised ports, such as
Jellyfin `8096` and qBittorrent `8080`. An explicit port still overrides both
standard and connector defaults, and reverse-proxy paths remain part of every
candidate.

## 2026-11-25: Release indexers save independently of connection tests

Saving a Torznab release indexer validates the feed URL, credential shape, and
download settings locally without contacting the indexer. An administrator can
save an indexer before its service is reachable, and connection failures remain
visible when the explicit test action is used rather than blocking persistence.

New and restored indexers default to generic Torznab search with audio category
`3000`. `POST /api/admin/release-indexers/test` performs the capabilities
request against the currently entered URL and optional API key. For a saved
indexer, an omitted API key reuses the encrypted saved credential without
returning it to the browser. The test response reports the advertised search
mode and audio categories but does not mutate saved configuration.

## 2026-11-25: Download clients own their Destination source

Each download client stores one Destination source because completed files come
from that client and must map back to a configured library source. The select
lists every active library source by display name, falling back to its path or
kind, including folder and Jellyfin sources. Release indexers continue to choose
the client, category, tags, and qBittorrent-side save-path behavior. If different
categories need different Peridot sources, they require different clients rather
than per-indexer destination overrides.

A folder destination supports targeted import scans of the completed torrent
paths. A Jellyfin destination runs the normal Jellyfin source scan after the
download completes and tracks changed media for downstream metadata work. The
qBittorrent category or manual save path must make completed files visible to
that Jellyfin library.

The migration copies an existing linked indexer's destination to its client
before dropping the indexer field. When multiple active indexers for one client
disagree, the earliest ordered indexer wins because a client can store only one
Destination source.

Saving a download client does not contact qBittorrent. Administrators can
configure a client before its service is reachable; live discovery and the
explicit connection-test endpoint remain optional. Save still validates the URL,
credential shape, and active Destination source.

## 2026-11-25: Settings opens on a read-only platform overview

The account avatar and `/settings` now lead to `/settings/overview`. Profile
remains a separate common settings destination. Overview is a full-workspace,
read-only Vue Flow surface with Peridot at the center. Library sources occupy a
background subflow on the left and metadata providers occupy the matching
background subflow on the right. Download clients occupy a third background
subflow below Peridot. Release indexers occupy a fourth background subflow at
the bottom right. Library sources and metadata providers retain their links to
Peridot. Download clients link to their configured Destination source, and
release indexers link to their configured download client, expressing the
transfer chain instead of drawing every connector as a direct Peridot spoke.
An indexer without a download client or a legacy client without an active
Destination source keeps a direct Peridot fallback link. Cards remain
individually identified inside their group. They show only the connector icon,
name, safe address, basic count or type, and connection status;
source paths, URLs beyond the host label, configuration, and credentials never
reach this shared screen. The central card keeps the standard card background
with a primary border and shows available album, playlist, podcast, and
audiobook totals. Playlist counts include the signed-in user's visible Liked
Tracks playlist. An explicit fit after node initialization adds graph padding.
Panning and wheel/pinch zoom remain available; node, link, and connection
editing stay disabled. Double-clicking a card opens its matching settings page:
Server for the Peridot hub, Library sources, Metadata providers, Release
indexers, or Download clients for the corresponding connection cards. Subflow
backgrounds do not
navigate.

Overview uses the authenticated `GET /api/overview` summary for every signed-in
user. The server checks readable folder sources and authenticates configured
Jellyfin sources with their stored server-side credentials under a bounded
timeout, small concurrency limit, and short cache. Metadata-provider cards show
only their icon, name, and active, configuration-required, or disabled status.
Download-client cards show their name and safe qBittorrent host; their status
remains unknown until a live transfer-client probe is added. The web client
refreshes the summary when focused and every 60 seconds. Online dots pulse
unless reduced motion is requested; offline, unknown, and disabled dots remain
static. Release-indexer cards show their name and safe Torznab host. Connections
use custom animated bezier edges.

## 2026-11-25: Web playback starts saved audio before streaming

The browser and desktop player attempts a device-local audio blob before
requesting a playback token whenever the active track is marked as saved. If
Cache Storage contains the copy, playback starts without contacting the audio
endpoint, so a reachable but slow server cannot make a saved track buffer.

Missing or unreadable saved audio falls back to streaming only while the server
is reachable and the catalog copy is available. Disconnected and unavailable
source states remain offline-only. Android already resolves its local file
before constructing a network playback request.

## 2026-11-25: Liked tracks controls the account offline preference

The liked-tracks playlist header replaces its per-playlist offline button with
the account-level “Make my liked titles available offline” switch. The setting
is one compact muted pill containing the larger shared cloud-download icon and
a short explanatory tooltip triggered by the whole pill. Its checked state
explicitly uses the primary token so the control remains visible in the dark
card header. It reads and writes the existing `likedTitlesOffline` preference
through `useLibrarySettings`, so changes stay synchronized with Settings →
Library and the established automatic liked-title download flow.

Manual playlists retain their playlist-specific offline save button. The shared
preference switch is local to the automatic liked-tracks playlist and follows
the same verification, saving, and disconnected disabled states as the Library
setting.

## 2026-11-25: Catalog update badges share one running-scan state

Albums, artist lists, audiobook lists, and podcast lists render one shared
`CatalogUpdateBadge` beside their counted result badge. The component owns the
task query and visibility rule, so every surface shows the localized outline
pill with the shared spinner only while a `library_scan` task is running.

Queued scans and other task kinds do not mark catalog results as updating.
Playlist lists are unchanged because their source and update boundaries are not
part of this catalog browse indicator.

## 2026-11-25: Search surfaces display at most 50 results

Library search uses a 50-element display budget. The combined All view allocates
that budget across tracks, albums, and playlists in their existing display
order; every category filter is independently capped at 50. External results
are capped at 50 after applying the selected media filter.

Search requests one 50-item page per library result type and no longer
auto-paginates. Category counts and virtualizer totals reflect the displayed
items so placeholders cannot reserve results that will not be shown. Selecting
a category remains the way to see that category's own first 50 matches when
another result type fills the combined All budget.

## 2026-11-25: Mobile fullscreen player fits the viewport without scrolling

The mobile fullscreen player is a fixed viewport layout, not a scrolling
document. The header, timeline, and transport controls reserve their full height;
the artwork carousel consumes only the remaining space. The square cover can
shrink with that space and is capped at `max-h-72`, growing to `max-h-96` at the
`sm` breakpoint. This keeps every control visible on short phones without
introducing a scrollbar or hiding the current track metadata.

## 2026-11-25: Catalog browse surfaces share counted virtual windows

Albums, artists, audiobooks, podcasts, and playlists use one counted,
offset-addressed card loader. The first page supplies the complete count, while
only the visible page neighborhood remains in Vue Query. Unloaded card slots
render reduced-motion-aware placeholders until their window resolves, and short
final rows never gain placeholders beyond the real count.

Artist detail album grids use the same windowed loader. Shared track tables keep
the complete count for the scrollbar and render skeleton rows for unloaded track
positions, so album, artist, audiobook, podcast, and other shared track-table
surfaces use one loading-row implementation. When pagination is exhausted, the
virtual count collapses to the actual loaded rows so filtered or stale totals
cannot leave permanent skeleton rows beneath the final track.

Playlist detail entries are virtualized against the main scroll container while
preserving drag reordering. Reordering uses the visible neighboring entry IDs
rather than virtualization-local DOM indexes, so a drop in a large playlist maps
back to the complete playlist order. Playlist detail still receives all entries
from its existing detail response; virtualization limits rendered rows rather
than changing the API.

## 2026-11-25: Discovery materializes the catalog in committed batches

Library discovery and catalog projection use one source-neutral batch boundary.
Folder scans stream bounded discovery batches, Jellyfin pages retain their
100-record import transactions, and targeted release imports use the same path,
while the catalog materializes at most every 500 unique committed media IDs and
once for the final partial batch.

Each materialization transaction captures old projection state, updates
`CatalogMedia`, reconciles artist links and media search terms, rebuilds each
affected album and artist once, replaces card search terms, and clears
projection-pending state. One catalog revision is published after the complete
batch. Albums, artists, and search therefore become usable during the scan and
completed batches remain available if a later traversal or remote request fails.

Folder discovery no longer retains the complete source file list. It yields
bounded batches while the breadth-first traversal continues; task progress stays
indeterminate until the source total is known. A final full catalog projection
remains available only for media still pending after discovery, covering older
database state, failed incremental materialization, and recovery paths. Normal
successful scans no longer perform a redundant full projection.

Album and artist counts are provisional while a scan is running and may increase
as later batches commit. The Albums page shows a small update badge beside its
count while a library scan is running. No public API or persistent schema change
is required.

## 2026-11-24: Connector instances use verified network discovery

Trusted connectors may expose one shared instance-discovery capability. The
server owns subnet enumeration, candidate generation, bounded concurrency,
protocol probing, deduplication, and sanitized results; connector code only
identifies its own service. Peridot onboarding now uses this engine while
retaining its public discovery route, port `17430`, health signature, and
response contract.

Administrators discover connector instances through the authenticated
`POST /api/admin/connectors/:kind/discover-instances` route. An empty request
searches localhost, loopback, and up to three private IPv4 `/24` subnets visible
to the Peridot server. An address hint limits the scan to that exact host, which
supports Docker bridge deployments that cannot infer the host LAN. The same
engine is available to future library-source and download-client connectors.

Jellyfin currently advertises port `8096` and probes both HTTP and HTTPS
regardless of a typed scheme. A response is accepted only when
`System/Info/Public` identifies `ProductName` as `Jellyfin Server`. Verified
HTTPS is preferred when one Jellyfin server responds on both schemes, and
results are deduplicated by Jellyfin server ID. Standard certificate validation
remains enabled; self-signed HTTPS is not accepted during this milestone.

qBittorrent advertises port `8080` and probes both HTTP and HTTPS. A response is
accepted only when the Web UI HTML contains the official
`qBittorrent WebUI` metadata or the older localized qBittorrent title together
with its bundled Web UI asset. The root page is inspected without credentials,
and verified HTTPS is preferred when both schemes respond.

The Jellyfin and qBittorrent forms start discovery automatically and provide a
rescan action. Typing an address starts a debounced targeted scan. Discovery
rows prefill configuration and do not render a selected or checked state. A
Jellyfin library operation must use an explicitly selected scanner result.
qBittorrent discovery is optional: its scanner result can prefill the URL, or
administrators can save a typed URL without contacting the client. Editing the
address invalidates the discovered choice. Credentials remain manual and are
never sent to the unauthenticated instance probe.
Removing a saved qBittorrent client is destructive: it is available only from
the row action menu and requires an explicit confirmation that names the client.

## 2026-11-24: Medias manager uses persistent administrator overrides

Administration includes a Medias manager at `/settings/medias`. It lists every
canonical `Media`, including unavailable records and zero-copy drafts, and opens
each record's metadata and source-backed copies in a right-side drawer.
Administrators can create, edit, reset, and delete media and copy records without
moving or deleting files on disk.

Administrator edits are durable field overrides. The actual `Media` or
`MediaCopy` column stores the edited value, while `manualOverrides` retains the
latest automatic/source value used by rescans and reset actions. Scans,
metadata enrichment, duplicate canonicalization, artwork updates, and canonical
copy refreshes continue updating that hidden source value without replacing a
manually overridden field. Availability, IDs, relationship identity, generated
timestamps, aliases, and scan/projection state remain system-owned.

Deleting a final copy leaves its media unavailable. Deleting media is a hard
delete: likes, history, copies, and aliases are removed; playlist entries retain
their snapshots and become unmatched. The manager's filters and paginator stay
outside the datatable's own scroll area so only rows scroll vertically, while
date cells expose the complete raw ISO timestamp through the native tooltip.

## 2026-11-24: Media owns identity and copies own files

The catalog now separates a stable canonical `Media` identity from one or more
source-backed `MediaCopy` rows. Likes, play events, playlists, queues, artwork
selection, catalog projections, and offline references use Media IDs. Source
identity, paths or external IDs, embedded metadata, file properties, recording
identities, and scan state live on copies.

Automatic matching merges copies without replacing the first canonical Media ID.
Aliases redirect stale IDs. Playback and display selection rank available copies
by lossless state, bitrate, file size, metadata completeness, library-source
order, import time, and copy ID. This makes canonical identity stable while
allowing a newly discovered better file to become the preferred playback copy.

## 2026-11-24: Connectors use explicit compile-time roles

One connector registry resolves trusted built-in implementations by role:
library source, release indexer, download client, metadata provider, or playlist
account. Focused capability interfaces and role-specific settings replace the
former mixed Source and Torznab model.

Torznab is a release indexer, qBittorrent is a download client, Path and Jellyfin
are library sources, and MusicBrainz and Discogs are metadata providers.
Playlist account and link storage plus the capability interface ship now, but no
production playlist adapter is registered. Connector code remains compiled into
the server; no user or remote code is loaded.

## 2026-11-24: Connector roles are direct settings destinations

The settings sidebar lists Library sources, Release indexers, Download clients,
and Metadata providers directly under Administration. There is no Connectors
parent entry or heading. The `/settings/connectors` overview remains available
as an unlinked direct-link page so existing links still resolve without adding a
second navigation level.

## 2026-11-24: This release uses a clean API and database break

Public catalog routes use `/api/media`. The Track, Torznab, and generic Source
compatibility APIs are removed without aliases. The migration graph is replaced
by one baseline for the Media/connector contract.

Existing server databases are not migrated or deleted automatically. Startup
detects the unsupported legacy marker and instructs the owner to back up and
remove the database manually. This avoids destructive startup behavior and
avoids carrying an obsolete Track/Source migration chain into the release.

## 2026-11-24: Client metadata resets while legacy audio waits for cleanup

Web query cache, player state, download-task storage, and offline manifests use
new generations. On first launch, the web client clears legacy metadata
databases and state while preserving `peridot-offline-audio-v1`. Android writes
new offline state under `files/offline-v2` and leaves existing `files/offline`
audio untouched.

Settings → Library exposes an explicit legacy-cache cleanup action. Old audio is
not deleted during startup or migration because those blobs may be the only
remaining playable copy of media unavailable from every connected source.

## 2026-11-24: Recent search albums use the library row list

When the search query is empty, recently searched albums render through the
same bordered, divided row surface and shared `CatalogCard` row layout as
library search results. The compact cover grid made recents visually distinct
from the results they open; the shared row list keeps navigation, playback,
likes, categories, and source provenance consistent while preserving scanable
album metadata at every viewport.

## 2026-11-24: Search fields disable native autocomplete

The global top-bar search and reusable list search set `autocomplete="off"`.
Search suggestions should come only from Peridot's explicit recent-search and
catalog surfaces instead of browser-entered history that varies by device.

## 2026-11-24: Search result tabs are URL-backed history entries

Switching the search results between Library and External sources uses
`router.push`, so browser Back and Forward restore the previous tab. External
sources is represented by `?tab=external`; Library omits the `tab` parameter.
Both locations preserve the current search query and unrelated route state.

Clearing the search or losing external-search availability canonicalizes the
URL back to Library with `router.replace`. An External sources URL also falls
back to Library while external results are unavailable, so the page never
renders an empty External panel.

## 2026-11-24: External imports use batched presence checks and durable tasks

Torznab search extracts an info hash from the release's `infohash` attribute,
`magneturl`, or magnet enclosure. Peridot never loads the complete qBittorrent
torrent list for search. It checks deduplicated hashes in batches of 50 through
qBittorrent's `hashes` filter, caches each client/hash result for 15 seconds, and
limits presence lookups to two seconds. Presence failures are fail-open: search
results still render without client status.

Results with a qBittorrent match are disabled and display Already added or their
current transfer progress. Results without a confirmed hash remain normal and
continue to use add-time duplicate detection.

Accepted imports create a durable `release_import` task owned by the initiating
user. The task begins in a new `waiting` status, which represents qBittorrent's
transfer without occupying the shared scan executor. A five-second monitor reads
each indexer's pending-import tag once, updates task progress and transfer
details, and promotes completed downloads to the normal task queue. Waiting
tasks survive server restart; running scans retain the existing interruption
behavior.

After download completion, the release task runs the source scan that extracts
embedded tags and queues the existing metadata-matching child task. Cancelling a
waiting import stops tracking and removes its pending Peridot tag, but never
removes the torrent or downloaded files from qBittorrent.

Tasks remain visible to all signed-in users, while download-start and
adding-to-library toasts are delivered only to their initiating user. Toast
stage events are deduplicated and ignored during replay or a fresh reconnect so
only new stage transitions notify.

## 2026-11-24: Completed imports scan only their torrent files

When a Torznab transfer completes, Peridot reads qBittorrent's file list and
stores the completed, safe audio paths on the durable release-import task. The
scanner resolves and scans only those paths. It does not recurse through the
entire folder source or run the unavailable-track sweep because an import does
not represent a complete source snapshot. A library with tens of thousands of
existing files therefore adds the new release without restating every old file.

The import's metadata child task carries the IDs of the tracks just processed,
so automatic metadata matching is also limited to the new release. Normal
library and source rescans continue to discover the full source, update
`lastSyncedAt`, and mark unseen tracks unavailable. Release-import tasks created
before this change have no stored path list and retain the full-scan fallback so
an upgrade cannot leave an in-flight import incomplete.

## 2026-11-24: External search exposes media filters

The External sources tab uses the same horizontally scrolling pill filter
surface as library search. Its initial filter set is All, Music, and Audiobooks,
and the selected filter is page-local rather than URL history state.

Music and Audiobook match only releases detected as that media type. Releases
without a resolved type remain available under All. The External sources tab
count continues to represent the complete result set so the Library tab can
preview all external availability without applying this tab's filter.

Filtered external results sort by seeder count descending. Releases with an
unknown seeder count sort after known values, and equal counts preserve indexer
result order.

## 2026-11-24: Torznab imports show inline per-attempt status

Torznab searches do not inspect qBittorrent for every returned release. That
would add one external lookup per result and make search latency depend on the
download client. Peridot tracks and polls only releases the user attempts to
add, using one status query per active import.

Each result row owns its import state. The download action becomes an
indeterminate spinner while the add request is pending, a determinate spinning
progress circle while qBittorrent reports progress, and a disabled check when
the torrent is ready or already present. Row metadata shows a localized transfer
state and percentage. Multiple attempts poll independently, and the existing
Play imported tracks action uses the most recently completed import.

qBittorrent Web API 2.14 changed `torrents/add` from the legacy `Ok.` text
response to a JSON receipt with success, pending, and failure counts. Peridot
accepts both formats and treats 202 JSON receipts as pending imports. When the
download client returns 409, Peridot identifies the release as already present,
shows a specific error toast, and leaves the row disabled as Already added.
The same duplicate response applies when Peridot's own release tag already
exists, so a previously tracked torrent is not mistaken for a new queued import.
Legacy `Fails.` responses remain generic failures because they do not identify
the conflict reason.

Polling stops when tracks are available or qBittorrent reports a terminal
failure. Attempt state is page-local: changing the search term does not cancel
started imports, while changing server scope or leaving the page clears the
queries.

## 2026-11-23: Virtual catalog surfaces reserve the full result count

Cursor paged catalog responses already include the complete result count. Catalog
card grids and track tables use that total for their virtualizer count instead
of the currently loaded page length, so the native scrollbar thumb represents
the complete collection from the first page and does not grow while paging.

The Albums grid uses offset-addressable pages around the visible virtual range.
It waits for a 250 ms scroll quiet period before requesting the new window, so
dragging does not queue every intermediate page. The first page remains active
for the total count while off-window album pages are removed from Vue Query
immediately. Large scrollbar jumps therefore load only the target neighborhood
instead of walking the cursor chain.

Other virtual surfaces still advance through cursor pages incrementally. The
intersection-observer sentinel remains for non-virtual surfaces such as search
rows and task history.

The Albums grid renders card-shaped loading placeholders for unloaded rows.
Rows containing placeholders are not measured into the virtualizer, so their
reserved estimate remains stable until real cards replace them. Reduced-motion
users receive static placeholders. Placeholders are limited to slots inside the
complete result count, so a fully loaded final row with fewer than one full row
of cards is not padded with misleading loading skeletons.

## Torznab release acquisition

Torznab supplies release search through a trusted built-in server integration. All signed-in users can search and import releases into the shared library. qBittorrent owns transfer progress and seeding. Peridot indexes the existing completed folder as a normal library source, which allows its read-only music mount and existing playback endpoint to serve downloaded files.

## 2026-11-23: External search uses a counted result tab

Global search automatically queries configured Torznab indexers for every
non-empty committed query, even while the Library tab is active. Completed
external searches expose their release count in the External sources tab, so
users can preview external availability without switching tabs. The selected
tab is page-local state rather than URL history state, defaults to Library, and
returns to Library when the query is cleared or external search becomes
unavailable.

External releases use the same rounded, divided list surface and compact row
geometry as library search results. Because Torznab provides no artwork, each
row uses the shared muted placeholder. The placeholder icon follows the
resolved type: book for audiobooks, microphone for podcasts, music note for
music, and the album icon for unresolved releases. The category badge uses the
same resolved type, and source name, seeders, size, and Torznab provenance
follow the library result conventions.

The library row play control is replaced by one Add to library action using the
download icon. External rows do not offer Play when ready. After a completed
import is indexed, Play imported tracks remains available outside the result
rows. Search request failures stay inline in the External tab. Queueing and
transfer failures use an error toast instead of an inline alert so the action
failure is noticeable without replacing result content.

## 2026-11-23: Desktop top bar shows task progress

The default application top bar restores the compact circular task indicator
at desktop widths and hides it below the `md` breakpoint. It combines active
administrator server work with offline download work, links to Settings → Tasks,
and lists the active work on hover.

Queued-only work renders an empty 0% ring instead of an indeterminate spinner.
A determinate combined percentage appears only while at least one task runs;
indeterminate running work still uses the spinning state. The server-offline
badge remains a separate indicator and stays visible at every breakpoint. This
supersedes the 2026-11-20 decision that kept task progress out of application
headers.

## 2026-11-23: Faster Jellyfin imports

Jellyfin scans fetch 500 audio items per API page instead of 100, so a 69 878
item library needs roughly 140 listing requests rather than 699. Catalog import
batches remain 100 rows and still publish before the next page is requested.

The rescan fast path now syncs artwork jobs in batch. Tracks with an already
valid cover and no pending job avoid per-track queries and writes, which were
the dominant SQLite cost on unchanged Jellyfin items. The scan task also records
cumulative discovery, artwork, database, and catalog timings so the slowest
phase can be identified without adding external profiling.

## 2026-11-23: Scan workers default to six

New installations use six scan worker threads. File discovery and local tag
parsing are the throughput-critical phases of a first scan, and three workers
left capable music servers underused. The administrator warning now starts above
eight workers so the default remains below the slow-storage warning while still
benefiting newer CPUs.

Existing saved worker counts are not rewritten by the migration. A server that
already has an explicit value keeps it, including the previous default of three.

## 2026-11-22: Search cards separate category and source provenance

Search result categories render beside the item title. Album and track playback
is embedded in the cover on compact result rows, matching the track-table
control, so album rows do not add a trailing play button. The trailing action
area remains for source provenance and likes.

Album summaries include the ordered, unique source kinds represented by their
currently available catalog tracks. A single source icon reports
“Provided from {source}”; multiple source kinds render every icon and report
“Served from multiple sources”. Source kinds come from active track projections,
so unavailable or removed sources do not appear in the search result.

## 2026-11-22: Completed searches are URL-backed browser history entries

Completed searches put the trimmed query in `/search?q=...` and create a browser
history entry. Search-page rendering and the global search input both share the
query route state, so Back and Forward restore the prior search term and its
results. Empty queries remove the parameter, and repeating the current query
does not add another entry.

The query is committed after the existing 250 ms search debounce. Other route
query state is preserved when the search parameter changes.

## 2026-11-22: Legacy Jellyfin plugin sources are normalized at startup

The plugin-system removal migrated the schema but left existing Jellyfin sources
stored with `kind = "plugin"`. Those rows lost the bundled Jellyfin icon and
Jellyfin-specific integration lookup, so they appeared as generic server
sources and could no longer rescan normally.

Application startup now upgrades only legacy rows whose top-level URL and
configuration URL match and whose configuration contains a non-empty library
ID. It restores the source identity and changes the kind to `jellyfin`.
Unrelated legacy plugin records remain untouched. A same-contract Prisma
data-only migration cannot be applied because the graph treats its from/to edge
as already satisfied, so this compatibility repair runs after database
migrations during server startup.

## 2026-11-22: Liked-title offline saving is opt-in

“Make my liked titles available offline” defaults to disabled for accounts and
devices without an explicit value. Automatic liked-title downloads can consume
substantial device storage and bandwidth, so the user opts in instead of
receiving that work by default.

Existing account preferences remain unchanged. The new default applies when an
account is initialized, when an uninitialized preference is returned by the
server, and when invalid or missing device state falls back to its default.

## 2026-11-22: The desktop player keeps likes in its right-side controls

The desktop player's track like action belongs in the right-side utility group
with the queue and volume controls. The left metadata block remains focused on
the title and credited artists, which preserves more width for scrolling
metadata. The same control continues to expose pending and disabled states and
remains present but disabled when no track is active.

## 2026-11-22: The PWA manifest is a public source asset

The web application keeps `manifest.webmanifest` in `apps/web/public` and
disables manifest generation in the PWA module. With the development service
worker disabled, the module does not generate a development manifest; the SPA
fallback previously returned `index.html` at `/manifest.webmanifest`, causing
the browser manifest parser to report a line-one syntax error.

Serving the manifest as a public JSON asset gives development and production one
authoritative manifest with the correct `application/manifest+json` content
type. Production service-worker generation and caching remain enabled while the
development service worker remains disabled.

## 2026-11-22: Fullscreen mobile player uses carousel gestures

The expanded `player=fullscreen` mobile surface uses one shared swipe system
built on VueUse `useSwipe` distances. Gestures lock to the first dominant axis
after 8 px. Left swipes advance and right swipes return to the previous track;
upward gestures never close the player. The persistent compact bottom bar does
not receive these gestures.

Artwork and metadata render as a three-position carousel containing the actual
previous, current, and next queue entries. Adjacent panels are visual-only,
`inert`, and hidden from assistive technology. Each carousel cell clips its own
content, and adjacent titles stay transparent until a horizontal drag or track
transition begins so preview text cannot overlap the centered title. Preview
selection follows normal queue order, shuffle history, unavailable-track
filtering, and repeat-all behavior. An exhausted shuffled repeat pass is
materialized when the left gesture begins so its preview is the track that
`next()` will actually play.

Gestures may begin anywhere except buttons, links, sliders, form fields, and
explicitly ignored elements. A downward close gesture is available outside the
scroll area or while the scroll area is at its top; otherwise downward movement
continues to scroll. Horizontal changes settle after 20% of the width or a fast
flick. Downward dismissal requires 20% of the player height or a fast downward
flick. Both animations use the standard 200 ms transition token.

Opening the fullscreen player from the compact bar starts the surface below the
viewport and animates it upward while the overlay fades in. Closing resets all
gesture offsets and animation state only after the route leaves fullscreen, so
the compact bar can always reopen a clean player surface.

The fullscreen player does not render a buffering label. It uses the same
top-edge animated loading ray as the desktop player. The active track's like
control is aligned to the right edge of its centered track panel, while nearby
preview panels remain visual-only.

## 2026-11-22: Mobile sidebars share swipe and backdrop behavior

The main and settings navigation sidebars use one shared VueUse `useSwipe`
composable. On mobile, the drawer follows horizontal touch movement directly:
rightward drags reveal the closed sidebar and leftward drags dismiss the open
sidebar. The drawer settles at the midpoint when the finger is released rather
than waiting for a swipe to end before playing a two-state transition. Desktop
no longer receives synthetic open/closed state from touch gestures.
Swipe-to-open is suppressed when the gesture starts in a text field or slider so
those controls retain their native horizontal behavior.

Both sidebars render a theme-token backdrop with background dimming and blur
while open. The backdrop is a labelled button, so tapping it closes the
sidebar while preserving a clear compact-screen escape action. Its opacity
tracks the drawer's drag progress. Button and backdrop actions still settle with
a 300 ms transition when no continuous drag is active.

Continuous positioning uses runtime transforms for the drawer, player surface,
and player carousel plus opacity for each backdrop. This is a narrow technical
exception to the no-inline-style rule because the values change on every touch
frame and cannot be represented by a finite set of Tailwind utilities. All
static visual styling continues to use shared Tailwind utilities and semantic
tokens.

The mobile navigation surface disables horizontal overscroll and panning and
uses a non-passive VueUse swipe listener. This claims horizontal touch gestures
inside the application so the browser does not interpret the sidebar-opening
right swipe as Back navigation. Browser-reserved system gestures remain outside
site control.

The backdrop sits above page content and catalog play controls, while the drawer
sits above the backdrop. The drawer ends above the fixed player so playback
remains available.

## 2026-11-22: Offline copies follow canonical duplicate IDs

Saved offline audio and metadata are reconciled against the current canonical
track IDs whenever the client is connected. Duplicate detection can promote a
different copy after a track was downloaded, so a saved manifest may reference
an ID that is no longer visible in the catalog. The client resolves saved IDs in
bounded batches and moves the cached audio, manifest metadata, and original save
time to the canonical ID on both web storage and Android.

The Android Media3 queue also treats a local cached file as playable when the
catalog marks its source unavailable. Runtime playback failure remains
authoritative after all start attempts are exhausted.

## 2026-11-22: Git hooks format commits and validate messages

The repository keeps its Git hooks in `.husky` and configures Git to use them
during `pnpm install`. The `pre-commit` hook synchronizes release versions from
the root package, runs the repository formatter, and stages the synchronized
manifests. The `commit-msg` hook runs Commitlint. Keeping these checks in shared
hooks keeps versions, formatting, and conventional commit messages consistent
across contributors without relying on editor-specific setup.

## 2026-11-22: Search includes playlists as catalog items

Global search treats playlists as a first-class catalog result alongside artists,
albums, tracks, audiobooks, and podcasts. The search route uses the paginated
playlist query and renders results with `CatalogCard`, so playlists keep the
same open, play, context-menu, and unavailable-state behavior as the Playlists
page. The result filters include a Playlists option, and empty searches do not
fall back to listing every playlist.

## 2026-11-22: Scrolled album headers show cover art on desktop

The shared scrolled detail header accepts optional artwork for collection
surfaces. Album detail passes its resolved, cache-aware cover into the dock. The
cover appears only at desktop widths and falls back to the bundled album icon
when artwork is absent or fails to load.

This keeps navigation, the collection title, and playback in one compact row
without changing the mobile dock or duplicating the album title. The optional
prop leaves artist, playlist, audiobook, and podcast headers unchanged until
they intentionally adopt artwork.

## 2026-11-22: Canonical album IDs own track-derived album links

Track-derived album links use the canonical album ID without also filtering the
album detail lookup by the track artist. Track credits can include guests that
are not album artists, so passing them as an artist query can exclude the album
even when its ID is present. Tracks without an album ID continue to use their
track artist and title as the fallback lookup.

Shared track title, table, context-menu, quick-pick, queue, and player links
therefore resolve the same album regardless of per-track featured credits.

## 2026-11-22: Catalog cards never show unavailable badges

Album, track, and playlist items use the same `CatalogCard` component and the
same availability presentation. Unavailable cards never render a status badge.
Their title is dimmed and exposes the localized unavailable label, while their
control replaces the play glyph with the bundled Basil cloud-off icon. The
control uses a muted surface and remains actionable. Selecting it clears the
track's runtime-unavailable state and starts the normal playback attempt; a
failed attempt restores the unavailable state through the player's existing
retry and skip flow. The shared track table and playlist track list show the
same cloud-off hint beside resolved unavailable titles and make their controls
retry through the same player path.

Item kind changes only playback, context-menu, link, metadata, and like
capabilities. It must not change how availability is presented. This supersedes
the earlier exceptions that retained unavailable badges on collection cards.

## 2026-11-22: Notification toasts use shadcn-vue Sonner

Peridot uses the shadcn-vue Sonner `Toaster` component and `vue-sonner` for
imperative toast notifications. Application code continues to call the existing
semantic `notify*` helpers; those helpers map localized title and description
descriptors into Sonner success and error toasts.

The shared UI wrapper keeps Sonner's compact card presentation while applying
Peridot popover, border, foreground, muted, and radius tokens through standard
Tailwind utility options. This avoids the generated wrapper's inline style
mapping and Lucide icons, which conflict with the project's styling authority.
All toast and dismiss icons use bundled Basil SVGs, and loading toasts use the
Peridot spinner.

Toasts remain top-right below the application top bar, show at most three at
once, dismiss to the right, and keep the existing five-second success and
eight-second error durations. Sonner's rich-color backgrounds remain disabled.

## 2026-11-22: The static web shell uses the Peridot title

Nuxt writes `Peridot` into the application's static document head. This gives
the browser a stable window and tab title while the client bundle, i18n, and Vue
application are still loading. Route and runtime metadata continue to replace
the title after initialization.

## 2026-11-22: Exhausted playback tracks become unavailable

When a track exhausts its playback-start attempts and is skipped, the shared
player records that track ID as unavailable for the current playback session.
The UI then uses the existing unavailable treatment: dimmed artwork and title,
with disabled play and queue-selection controls. No additional status badge is
added. Track titles in lists, cards, menus, the queue, and both player layouts
also expose the localized native `title` label “This title is unavailable.”

Runtime-unavailable tracks are excluded from future queue selection and
collection playback, including saved offline copies whose audio also failed.
Such a failed copy does not retain its “Available offline” label because that
copy is not currently playable.
Android reports the same IDs in its playback snapshot so its embedded web UI
matches browser playback. This state is session-local and is discarded when the
player queue scope is cleared; it is not catalog availability and does not alter
the server record.

Each track that newly becomes runtime-unavailable also produces one localized
error toast with the track title. The toast follows the unavailable state shared
by browser and Android playback, so it appears whether the failed track was
skipped or playback stopped. Retry attempts and repeated Android snapshots do
not produce additional toasts.

## 2026-11-21: Automatic track skips do not wrap

Automatic advancement after exhausted playback-start attempts traverses the
active queue once. Repeat-all may resume a queue after normal completion or a
manual next action, but it cannot renew the queue during automatic failure
handling.

The web shuffle path treats a forced advancement as exhausting its current
shuffle pass. Android temporarily requests the next Media3 item with repeat
disabled, then restores the user's repeat mode. If no later playable item
exists, playback stops and exposes the final error instead of repeatedly
retrying the queue.

## 2026-11-21: Unavailable tracks rely on playback controls

Resolved tracks do not render a redundant “Unavailable” badge in track tables,
playlist track lists, or shared catalog cards. Their title remains dimmed and
their play control remains disabled, while catalog-card controls retain the
localized unavailable tooltip.

Tracks with a saved offline copy still show “Available offline.” Album, artist,
and playlist collection status labels remain unchanged. Playlist entries without
a resolved local track also retain their status label because they have no track
play control.

## 2026-11-20: Detail headers dock after scrolling out of view

Album, artist, playlist, audiobook, and podcast detail cards use one shared
`ScrolledHeader`. Once the entire full card has crossed above the main content
viewport, a fixed compact header appears below the application top bar with an
icon-only history-aware Back control, the collection title, and the collection
play control.

The compact play control reuses the page's existing handler, playable state,
active playback state, and localized play/pause label. It therefore has the
same pending-start, pause, offline, and unavailable behavior as the full header
control. The dock is hidden whenever any portion of the original card is still
visible.

## 2026-11-20: Card lists use two columns on mobile

Every page-level card list starts with two columns at mobile widths, matching
the album list. The shared virtual card grid applies this to standard, wide, and
compact layouts while preserving their existing larger breakpoint column
counts. Home and the non-virtualized recent-search cards use the same
two-column mobile rule directly.

This keeps card width and scan order consistent across Albums, Artists,
Playlists, Audiobooks, Podcasts, detail-page album collections, Search, and
Home.

## 2026-11-20: Linked track rows hold a short selection highlight

Track links already target album title anchors through the shared
`#track-title-*` hash flow. The album track table reuses that decoded target to
scroll to the row and briefly apply `bg-primary/10`, rather than adding a second
navigation representation.

The linked row holds the primary tint for two seconds, then fades back to its
normal background with the standard Tailwind color-transition utilities. The
highlight timer is cleaned up when the target changes or the table unmounts.
Reduced-motion users receive the same two-second state without the color
transition.

Track jumps center the linked row in the main scroll viewport, and title anchors
use a `scroll-mt-20` safe zone. This keeps the highlighted row clear of the
fixed compact detail header at the top of the main content area.

## 2026-11-20: Catalog cards use one item-aware component

Album, playlist, and track items displayed as cards use one polymorphic
`CatalogCard`. Album, playlist, and Home card surfaces pass a discriminated item
model, while the sidebar keeps its denser `QuickPickTile` layout and track
collections keep the shared table.

The card frame follows the existing album card, including its compact mode,
cover, play control, unavailable tooltip, mobile treatment, and metadata
spacing. Albums and music tracks show the card like button; playlist cards do
not. Playlist liking remains available through the playlist context menu.

The context menu is selected from the item kind. Albums use
`AlbumContextMenu`, tracks use `TrackContextMenu`, and playlists use
`PlaylistContextMenu`. Manual playlists retain playback, like, rename, delete,
and open actions, while the automatic liked-tracks playlist exposes only play
and open.

This supersedes the earlier Home-only adoption of `AlbumCard`.

## 2026-11-20: Liked tracks cover uses a darker primary tint

The generated liked-tracks cover uses `bg-primary/40` instead of
`bg-primary/60`. This produces a darker, more muted background on the
dark-first surfaces while keeping the cover color linked to the active primary
theme token. The white Basil heart treatment is unchanged.

## 2026-11-20: Catalog detail back buttons follow browser history

Album, artist, playlist, audiobook, and podcast detail surfaces use one shared
`BackButton`. It performs a single Vue Router history step when the current
browser history state has a previous application entry. Direct or deep-linked
entry without that state falls back to Home.

Contextual catalog links in empty and error states continue to point to their
specific list pages instead of using history.

## 2026-11-20: Home albums use the catalog album card

Album items in Home quick picks render through the same `AlbumCard` component
used by the album list. Track quick picks continue to use `QuickPickTile`.
Album playback, liking, unavailable state, metadata links, and context-menu
behavior therefore stay aligned across both catalog surfaces.

## 2026-11-20: Unplayable tracks skip after three attempts

Track startup gets three total attempts: the initial load and up to two automatic
retries. After the third non-policy failure, the player clears the loading and
error state and advances to the next item in the active queue. Queue advancement
does not wrap back to the failed track solely because repeat-all is enabled.

The same rule applies to the web and Android media engines. Authentication
redirects remain terminal without queue advancement, and an autoplay rejection
continues to ask the user for playback rather than skipping the track.

## 2026-11-20: Home uses liked tracks and quick-pick content

The “Suggested for you” Home surface is a single uncategorized card grid. It
shows the automatic Liked tracks playlist card alongside the same mixed track
and album items used by Quick pick, rendered with the shared card layout so
every item has the same dimensions. Separate album, track, and playlist groups
are not rendered.

Home reuses the quick-picks query so a successful play refreshes the content
through the existing play-history version signal. It does not issue an
additional catalog-wide suggestion query or maintain a second recommendation
surface.

## 2026-11-20: Track rows open the track context menu

Every track-list row opens the track context menu from a right click or long
press. Artist and album links stop the context-menu event from bubbling to the
row so their matching catalog menus remain authoritative.

Playlist entries without a resolved local track remain plain rows because there
is no track menu target. The shared row wrapper keeps table and playlist
behavior consistent without changing unmatched-entry rendering.

This was superseded on 2026-11-29: unresolved playlist entries now retain the
shared track menu with catalog-only actions disabled.

## 2026-11-20: Task progress stays out of application headers

Task progress is shown in Settings navigation and Settings → Tasks rather than
as a circular activity indicator in the default or settings header. The header
continues to show the server-offline badge because connection state is separate
from background work.

## 2026-11-20: Add-to-playlist uses a searchable submenu

The track context menu opens addable playlists in a nested
`ContextMenuSubContent` surface instead of a modal dialog. The submenu preloads
every paginated manual playlist, filters the loaded names locally, and excludes
the read-only liked-tracks playlist.

Playlist creation remains available from the submenu and continues through the
existing name dialog before adding the selected track. Successful additions
close the context menu; failed additions leave the submenu open so the localized
error remains visible.

## 2026-11-20: Collection playback feedback is immediate

Every available collection play control records a shared playback target and
switches to pause synchronously before waiting for track data. The target covers
albums, artists, playlists, audiobook and podcast collections, and quick picks.
Clicking pause while the collection is still loading cancels that pending start.

The audio engine ignores optimistic playback intent until the collection tracks
resolve. This keeps the UI responsive without resuming a previously selected
track while the newly requested collection is buffering.

## 2026-11-20: Cached artwork skips the image fade

Artwork resolved from the local artwork cache renders without the shared
300-millisecond opacity transition. This prevents already available cover art
from repeating a loading animation whenever its component mounts. Artwork that
misses the cache still fades in after its network load, and reduced-motion users
continue to receive no transition in either path.

## 2026-11-20: Liked tracks is a virtual automatic playlist

The first automatic playlist has the reserved ID `liked`, the public kind
`liked-tracks`, and the title “Liked tracks.” It is derived from the signed-in
user's music likes rather than persisted as a `Playlist` row. This keeps
membership authoritative to `TrackLike` without synchronization jobs or a
schema migration.

Automatic playlists appear before manual playlists and use the normal playlist
list and detail response shapes, with `kind` distinguishing their capabilities.
Liked tracks are ordered newest-like-first, remain visible when unavailable,
and use the standard playlist offline-save flow. The cover is generated as a
white Basil heart on a darker primary-derived background rather than a track-art
collage, keeping the treatment linked to the active theme.

Automatic playlists are read-only. Rename, delete, add-item, remove-item, and
reorder requests return `409 automatic_playlist_read_only`; membership changes
only through track likes. The detail view retains playback, track search,
context menus, and offline saving, while omitting per-track like controls
because every entry in this automatic playlist is already liked. The standalone
`/liked` page is removed; the sidebar's Liked Tracks entry opens
`/playlists/liked` through the shared playlist detail surface.

Playlist cards do not expose a separate offline-download control. Offline saving
stays on the playlist detail surface and in the existing bulk download flows so
the cover actions remain limited to opening and playing the playlist.

## 2026-11-20: Unavailable album playback remains discoverable

Album card playback uses `aria-disabled` instead of the native `disabled`
attribute while no catalog or saved track can be played. This keeps the control
focusable so pointer and keyboard users can read its localized “Unavailable”
tooltip. The click handler still refuses playback, and an actively playing album
remains enabled so it can be paused even if its source becomes unavailable.

`album.available` is the authoritative immediate-play state, including albums
that are playable from a connected server or from local offline copies. The card
does not infer a different availability rule from connection state. When the
server is offline or live credentials are unavailable, its playback action
resolves saved tracks directly before requesting anything from the server.

Playing an album starts the whole collection, so offline availability requires
every album track to be saved. A partially saved album is shown as unavailable
and cannot start playback; a complete saved copy remains playable after source
removal or loss of connectivity.

## 2026-11-20: Mobile catalog text does not scroll automatically

Overflow-aware catalog text stays still until pointer or focus interaction on
every viewport. Only an explicit `always` scrolling mode starts automatically,
which remains reserved for active player metadata.

## 2026-11-20: Playback state is device-local

The selected track, active queue, shuffle state, and playback position are
stored in browser-local storage scoped by server and user. Reloading or
reopening the client restores that snapshot with playback paused; the selected
track and elapsed position remain visible.

The player does not read or write queue state through the server. The durable
queue API and its database models are removed. Playback state does not follow
an account to another device, and clearing site data removes it. Duplicate
track aliases are applied when the client resolves its locally persisted queue
against the catalog or offline copies.

## 2026-11-20: Album card playback stays visible on phones

Album card playback remains a hover-revealed overlay on larger viewports but is
always visible below the `sm` breakpoint. The button uses a 44px touch target and
a larger play or pause icon on phones so playback does not depend on a hover
state that touch input cannot provide.

## 2026-11-20: Catalog names share link and context-menu behavior

Every catalog artist and album name rendered in the web client is a navigation
link and a right-click menu trigger. Shared `ArtistLink`, `AlbumLink`, and
`TrackArtistLinks` components own that behavior so cards, track lists, dialogs,
queue views, and player surfaces cannot drift.

Artist references that contain only a name resolve their full catalog summary
when the menu opens. Album references derived from tracks use the track's
album identity and metadata, keeping the existing track and album response
contracts unchanged.

## 2026-11-20: Preference initialization ignores legacy local values

An account without a stored liked-titles preference initializes from the enabled
default. Previously stored browser-local values are not imported during account
initialization. The current server preference remains authoritative on every
device after initialization.

## 2026-11-19: Partial task failures remain completed with warning state

Durable tasks use `completed` for successful execution even when some items could
not be processed. The task response distinguishes that outcome with
`api.message.taskCompletedWithErrors`, and Settings → Tasks labels it
“Completed with errors” using the warning token instead of presenting it as a
terminal failure.

The persisted `failureSummary` remains available for logs, while the localized
`failureMessage` provides user-facing copy. Older completed task rows without a
stored failure message derive the same completion warning when serialized.

## 2026-11-19: Built-in plugins receive a 60-second startup allowance

Fastify's default 10-second plugin timeout can expire while Swagger UI performs
its first filesystem-backed initialization in a constrained deployment. Peridot
allows built-in plugins 60 seconds to initialize instead of treating a slow
container startup as a permanent failure.

The limit remains finite so a plugin deadlock still fails startup and the
container health check can report the failure.

## 2026-11-19: Offline downloads are persistent device tasks

The liked-titles preference is stored on the user account. A device verifies it
from `GET /api/users/me/preferences` after authentication. If the account has no
stored value, the device initializes it from the enabled default. The current
server value then becomes authoritative on every device.

Track, album, audiobook, podcast, playlist, and liked-title offline saves all
enter one persistent per-server/user device queue. The queue stores task state
and target descriptors in IndexedDB but never stores credentials. It runs one
task and one download at a time, resumes interrupted work after restart, pauses
while disconnected, retries failed items twice, and preserves completed files.
Completed task history is retained for 30 days and capped at 100 entries.

The browser file-download action is separate from offline storage. It continues
to download a file directly and does not create an offline task.

## 2026-11-19: Server and offline work share one task display

Settings → Tasks is available to every signed-in user and combines durable
server work with device offline-download work in one active list and one history
list. Server rows remain administrator-only; device rows use the signed-in
user's scoped IndexedDB queue. The topbar and Tasks navigation expose one
combined activity indicator instead of separate server and download indicators.

Task actions remain scoped to their owner: server queue and stop requests still
use the administrator task API, while download cancel, stop, and retry continue
to update only the local device queue. Mixing the rows in one view avoids
parallel task surfaces without changing either execution model.

## 2026-11-19: Source removal preserves catalog and user references

Removing a source keeps a hidden source tombstone and all of its track rows,
marks those tracks unavailable, and retains catalog projections, likes,
playlists, history, and offline downloads. Normal browse, search, and
recommendation queries exclude unavailable entries. Personal surfaces can opt
into unavailable records, and an explicitly downloaded audio copy remains
playable after its source is gone. A device-local player queue is unaffected by
server source removal.

Removal updates tracks and projections in bounded batches inside one
transaction and publishes live administrator-only progress over the realtime
connection. It is not a background task. The `DELETE` response is the durable
completion boundary; concurrent removal attempts receive a conflict.

Adding the same path, URL, or built-in integration identity later restores the
same source and track IDs and queues a scan, so likes and saved references
reconnect automatically. Source configuration and credentials are cleared when
the source is removed and credentials must be supplied again.

## 2026-11-19: Task remaining-time estimates use conservative observed progress

Settings → Tasks replaces a running task's start timestamp with a
`<duration> Remaining` estimate when the task has a valid start time,
determinate progress, at least 10 seconds of elapsed execution, at least 5%
progress, and work remaining.

The estimate divides elapsed execution time by completed items and multiplies by
remaining items. Durations round up to minutes, hours, or days with `Intl`
formatting. Queued tasks continue to show their queued timestamp, and running
tasks without a reliable estimate show no timestamp. A historical duration model
or additional dependency is not required for this first implementation.

## 2026-11-19: Failed task executions retry twice

When a durable task executor reports a failed run, the task returns to the queue
and starts again, up to two additional attempts. The original task row and its
source, parent, and force-refresh context are retained; retry progress and failure
fields are cleared before each new run.

Cancellation, server interruption, parent failure, missing executors, and completed
runs with partial errors are not automatically retried. Administrator cancellation
can still remove a queued retry or stop a running retry. A task becomes terminally
failed only after its third failed execution.

## 2026-11-19: Duplicate detection is automatic and catalog-level

Tracks are compared across every configured source and media type using
recording-level MusicBrainz, ISRC, and AcoustID identities first. Tracks without
identities may match only when normalized titles and artist sets agree and known
durations are within one second; audiobook chapters and podcast episodes must
also share their collection title.

The best available copy remains canonical, ranked by lossless status, bitrate,
file size, metadata and artwork completeness, configured source order, import
time, then track ID. Other copies are hidden through `duplicateOfId` without
changing source availability or deleting files. Catalog searches, cards, and
counts exclude hidden copies. Likes, play history, and playlist entries move to
the canonical copy, while track APIs and persisted client queues resolve old IDs
through aliases.

Durable duplicate detection runs after scans and metadata changes, after source
order or membership changes, and once at startup when the algorithm version
changes. There is no manual review or override workflow.

## 2026-11-19: Android media notification opens the full player without runtime permission

Media-session notifications are exempt from Android 13's
`POST_NOTIFICATIONS` runtime permission. Peridot omits that permission and
keeps a Media3 controller connected while its Capacitor plugin is active so the
raw service transport commands produce the platform media player and controls.

The media session activity uses the `peridot://player` deep link. The Android
web shell handles both cold launches and `appUrlOpen` events by adding the
existing `player=fullscreen` route query. Routes without the shared player
layout are redirected through the home route first.

## 2026-11-19: Jellyfin cover art is fetched eagerly during scans

Cover images referenced by Jellyfin scan items are fetched once per unique
source cover with bounded concurrency while the source batch is being imported.
The stored image is attached before its tracks enter the catalog, so a normal
album import does not expose a temporary coverless state.

Artwork retrieval remains best-effort. Missing or failed eager fetches leave the
track available and create an artwork job so a later artwork task or rescan can
retry the cover.

## 2026-11-19: Cancelling queued tasks removes them from task history

Administrator cancellation deletes a task that is still queued because it has not
started. A running task is stopped and retained in terminal history so completed
or partly completed work remains auditable.

## 2026-11-19: Source removal deletes source-owned tracks

Removing a folder, URL, or built-in integration source deletes every track owned
by that source and its catalog projections. Deleting only the source record is
not sufficient because the optional track relation would otherwise leave those
tracks visible as source-less catalog entries.

## 2026-11-19: Jellyfin is a direct built-in source integration

Jellyfin is part of the application and requires no installation or enablement
lifecycle. The server owns a small internal registry of trusted integrations for
source discovery, validation, scanning, artwork, and playback.

Future integrations are compile-time additions shipped with Peridot. They may
reuse generic source configuration, encrypted credentials, scans, artwork,
playback, tasks, and removal. They must not introduce user-supplied runtime code
or a public execution boundary without a separate security design.

Runtime configuration is persisted as non-secret JSON on the source record, while
credentials are encrypted with the existing source credential purpose. The
database does not retain installation or enablement state.

## 2026-11-19: Source integrations use generic persistence

All integration-specific non-secret state belongs in `Source.configuration`.
This allows a future trusted integration to add behavior without adding another
configuration table or changing scan, artwork, playback, and task orchestration.
An integration-specific source identity is stored for duplicate detection.

Public source kinds remain a typed union. Adding a new built-in integration
therefore changes the contract, server registration, and web source form
explicitly rather than accepting arbitrary external strings.

## 2026-11-19: Credentials remain server-side

Jellyfin and any future integration must send credentials only to the Peridot
server. The server encrypts them with the source credential purpose and never
includes them in source responses, logs, task details, playback URLs, or browser
payloads.

## 2026-11-17: Media type is automatic

Each track's media type is derived from authoritative source metadata or embedded
file metadata. Ambiguous tracks default to music. Classification does not use
title or folder-name heuristics, and the web client does not expose manual media
type controls.

## 2026-11-17: Background work uses durable tasks

Source scans, metadata matching, catalog projection, and artwork retrieval use the
shared task queue. Task responses expose safe source display names, bounded
labeled details, progress, and lifecycle timestamps. Source paths, credentials,
and arbitrary integration payloads are never exposed.

## 2026-11-16: SQLite and the single Fastify listener

SQLite is the current persistent store. The production image serves the web
application, API, audio, realtime traffic, and public health endpoint through one
Fastify listener on port 17430. Persistent state lives in `/data`; the music mount
is read-only.

## 2026-11-16: Self-hosted and user-controlled services

Peridot does not embed shared provider keys or proxy credentials through a
Peridot-hosted service. Optional integrations use services and credentials chosen
by the owner.

## 2026-11-15: Offline behavior is explicit

TanStack Query persists authenticated server state per server and user in
IndexedDB. Audio becomes available offline only through explicit track, album, or
playlist downloads, except for the enabled liked-title preference. The active
player queue and position are device-local and never synchronize through the
server.

## 2026-11-14: Activity storage is private

Likes, play events, quick-pick ranking, and playlists are scoped to the signed-in
user. The player queue is scoped to the server and user in local browser storage.
Public API responses and realtime events must not leak one user's activity to
another.

## 2026-11-13: Authentication uses expiring server sessions

Passwords are hashed server-side. Browser sessions use opaque bearer tokens with a
same-site cookie scope, and realtime connections use single-use tickets. Revoking
a session closes its active realtime connection.

## 2026-11-12: Browser playback uses short-lived track tokens

The authenticated web client requests a short-lived playback token for one track.
The audio endpoint accepts only that track's valid token and supports original
audio with HTTP range responses. Playback tokens are redacted from request logs.

## 2026-11-11: Branch channels

`dev` is development, `master` is beta, and `vX.Y.Z` tags are production releases.
No work is pushed, tagged, published, or deployed without owner authorization.

## 2026-11-10: UI styling authority

Use standard Tailwind utilities, existing shadcn-vue variants, and the shared theme
tokens in `packages/ui/src/tokens.css`. Do not add component CSS blocks, inline
visual styles, arbitrary Tailwind values, hardcoded colors or dimensions, or local
theme overrides.

The dark and light palettes, Poppins typography, radii, and shadows in the shared
tokens are authoritative.

## 2026-11-10: Icons are bundled Basil SVGs

Use Basil icons through bundled Iconify data so UI rendering works offline. Icons
inherit semantic colors and standard Tailwind sizing. The play icon is
`basil:play-solid`.

## 2026-11-09: Apache-2.0

Peridot is licensed under Apache-2.0. All first-party package metadata uses
Apache-2.0, and `LICENSE` is preserved.
