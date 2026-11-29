<p align="center">
  <img
    src="packages/ui/src/assets/brand/logo-title.png"
    height="128"
    alt="Peridot app icon"
  />
</p>

<h3 align="center">Your self-hosted music platform</h3>

<p align="center">
  <strong>Peridot gives you total control over your music library.</strong><br />
  No ads. No paywall. You have control.
</p>

<img
  src="packages/ui/src/assets/ui-demo.png"
  width="800"
  alt="Peridot library interface"
/>

## Install with Docker

1. **Create a Compose file**

   Save this as `compose.yaml`.

   ```yaml
   name: peridot

   services:
     peridot:
       image: "ghcr.io/ciriak/peridot:${PERIDOT_CHANNEL:-stable}"
       restart: unless-stopped
       stop_grace_period: 45s
       ports:
         - "17430:17430"
       volumes:
         - "peridot-data:/data"
         - "./music:/music:ro"

   volumes:
     peridot-data:
   ```

   *Note: `beta` and `dev` channels are also available*

2. **Start it**

   Run this from the folder with your Compose file.

   ```sh
   docker compose up -d
   ```

3. **Open Peridot**

   Go to **http://YOUR_SERVER_IP:17430** in your browser.

## Updates and database backups

Peridot checks the public GitHub repository automatically every six hours.
Settings → Server shows when a newer image is available. To apply it, pull the
new image and recreate the container:

```sh
docker compose pull peridot
docker compose up -d peridot
```

Browser, desktop, and Android web assets update silently in the background
without a GitHub sign-in.

Pulling an image only downloads new image layers and does not touch the
`/data` volume. The risky step is recreating the container while a scan or other
task is still writing SQLite. Give Peridot at least 45 seconds to stop. The
included Compose service sets `stop_grace_period: 45s`; managed deployments
must configure the equivalent value. For a Coolify-generated service, ensure
its service Compose contains:

```yaml
services:
  peridot:
    stop_grace_period: 45s
```

Peridot applies committed database migrations automatically before the server
starts after an image update. When migrations are pending, it first writes a
consistent SQLite snapshot to the `backups` directory beside the database. The
container path is `/data/backups`, and the three newest snapshots are retained.
Artwork is normalized separately into `/data/artwork` as deduplicated WebP
files, so migration snapshots contain only catalog metadata.

If a migration fails, Peridot does not start the server. Review the container
logs and keep the reported snapshot together with `peridot.db.key` or your
configured `PERIDOT_CREDENTIAL_KEY`; provider credentials in database snapshots
cannot be decrypted without the matching key. To roll back, stop the container,
and replace the complete database state on the same `/data` volume: the
snapshot, `peridot.db.key`, and no database files from the newer instance.
Never restore only `peridot.db` while leaving its old `-wal`, `-shm`, or
`-journal` sidecars beside it; those files belong to a different database
generation and can make the restored SQLite file unreadable. Then run the
previous Peridot image.

Peridot checks SQLite integrity before startup and after migrations. A malformed
database stops the container with an actionable error instead of serving API
requests that all return HTTP 500. Use `PERIDOT_DB_INTEGRITY_CHECK=full` for the
slower complete check or `off` only when intentionally bypassing the preflight.
Normal shutdown checkpoints and truncates the WAL; the supplied Compose service
allows 45 seconds for that cleanup before Docker stops the process.

If requests return `database disk image is malformed`, stop Peridot and rebuild
the SQLite file from its readable table data:

```sh
docker compose stop peridot
docker compose run --rm --no-deps --entrypoint pnpm peridot db:check
docker compose run --rm --no-deps --entrypoint pnpm peridot db:recover -- --replace
docker compose up -d peridot
```

Recovery creates and fully verifies a new SQLite file, rebuilds every index from
the readable table rows, and only then replaces the database. The malformed
database and any WAL, SHM, or journal sidecars are retained in `/data/backups`.
If a table page itself cannot be read, recovery stops and leaves the original
database in place. Do not run recovery while the Peridot container is running,
and make sure `/data` has enough free space for a second database.

This Media and Connectors refactor is a pre-release schema reset. Existing
Track/Source databases are not migrated. Back up the existing database, remove
it from `/data`, and restart Peridot to initialize the new schema. Peridot will
not delete or recreate an old database automatically.

Album covers and artist portraits are regenerated from their configured sources
after upgrading to the external artwork cache. To reclaim old SQLite BLOB pages
after a migration, stop the server and run:

```sh
docker compose stop peridot
docker compose run --rm --no-deps --entrypoint pnpm peridot db:vacuum
docker compose up -d peridot
```

The process requires free disk space at least 20% larger than the database.
Vacuum refuses to run when SQLite integrity checks fail.

## Features

- ### 🗂️ Local-first catalog
- ### 🛜 Offline play
- ### 🧩 Automatic metadata association


## 🚀 Coming soon

- ### 🔄 Playlists import
- ### ✨ AI suggestion *(But only if you want it !)*

## Concepts

### Files, Data & Hosting

Peridot do NOT host or download audio files by itself.

### Media

<u>A media is **NOT** a file</u>

Can be a music track, an audiobook or a podcast episode.

A media can have multiple files associated to it (If provided from multiple data-source for example), if a data source is unreachable, another data-source can be used as a backup.

### Library source

A reachable location that provide the raw audio files for medias

### Download client

An external client that can be used to download files, a BitTorrent client for example.

Download clients are **NOT** data source.

Each download client stores the library source where its completed files are imported. A client can be saved before its service is reachable; connection discovery and testing are optional.

### Metadata provider

An external metadata source that can provide additional data about a media (artists, albums, cover art...)

### Connectors

Various services that can be integrated into Peridot to provide additional fonctionnality (Torrent search, playlist sync...)

Connectors have explicit roles:

- **Library source**: provides playable files, such as a folder or Jellyfin.
- **Release indexer**: searches external releases, currently Torznab.
- **Download client**: transfers a selected release, currently qBittorrent.
- **Metadata provider**: enriches media with MusicBrainz or Discogs.
- **Playlist account**: links and synchronizes a remote playlist. The contract
  exists, but production playlist adapters are not included in this milestone.

The settings sidebar keeps these roles separate with direct Library sources,
Release indexers, Download clients, and Metadata providers destinations.
Torznab is not a library source, and qBittorrent is not a media library.

### Tasks

Internal tasks that are run by the Peridot instance, like media scanning, metadata sync...


