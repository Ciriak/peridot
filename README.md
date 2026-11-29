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

1. **Create a Compose file and environment file**

   Save this as `compose.yaml`. PostgreSQL stays private to the Compose network.

   ```yaml
   name: peridot

   services:
     postgres:
       image: postgres:17-alpine
       restart: unless-stopped
       environment:
         POSTGRES_DB: ${POSTGRES_DB:-peridotdb}
         POSTGRES_USER: ${POSTGRES_USER:-peridot}
         POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-peridotpassword}
       healthcheck:
         test:
           - CMD-SHELL
           - pg_isready -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"
         interval: 5s
         timeout: 5s
         retries: 12
         start_period: 10s
       volumes:
         - "postgres-data:/var/lib/postgresql/data"

     peridot:
       image: "ghcr.io/ciriak/peridot:${PERIDOT_CHANNEL:-stable}"
       restart: unless-stopped
       stop_grace_period: 45s
       depends_on:
         postgres:
           condition: service_healthy
       environment:
         PERIDOT_DATA_DIR: /data
         POSTGRES_HOST: postgres
         POSTGRES_PORT: "5432"
         POSTGRES_DB: ${POSTGRES_DB:-peridotdb}
         POSTGRES_USER: ${POSTGRES_USER:-peridot}
         POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-peridotpassword}
       ports:
         - "17430:17430"
       volumes:
         - "peridot-data:/data"
         - "./music:/music:ro"

   volumes:
     peridot-data:
     postgres-data:
   ```

   Create `.env` beside the Compose file. Change the password before exposing
   Peridot beyond a trusted local network.

   ```sh
   POSTGRES_DB=peridotdb
   POSTGRES_USER=peridot
   POSTGRES_PASSWORD=peridotpassword
   PERIDOT_CHANNEL=stable
   PERIDOT_PORT=17430
   ```

   `beta` and `dev` channels are also available.

   Set `DATABASE_URL` to use an external PostgreSQL database instead of the
   bundled `postgres` service.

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
new images and recreate the services:

```sh
docker compose pull postgres peridot
docker compose up -d
```

Browser, desktop, and Android web assets update silently in the background
without a GitHub sign-in.

Pulling images does not touch the PostgreSQL or Peridot data volumes. Give
Peridot at least 45 seconds to stop active work. The included Compose service
sets `stop_grace_period: 45s`; managed deployments must configure the
equivalent value. For a Coolify-generated service, ensure its service Compose
contains:

```yaml
services:
  peridot:
    stop_grace_period: 45s
```

Peridot applies committed database migrations before the server starts. A
PostgreSQL migration run is transactional, so a failed migration is rolled back
instead of partially updating the schema. Take a logical backup before updating
a production deployment:

```sh
docker compose exec -T postgres \
  sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > peridot.sql
```

Restore a backup while Peridot is stopped:

```sh
docker compose stop peridot
cat peridot.sql | docker compose exec -T postgres \
  sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose up -d peridot
```

The PostgreSQL database lives in the `postgres-data` volume. `/data` continues
to hold Peridot logs, artwork, and the credential-encryption key. Back up the
database and `/data` together when provider credentials must remain decryptable.

This release uses a fresh PostgreSQL schema baseline. Existing SQLite catalog
data is not imported automatically. Old SQLite files are left untouched, so
they remain available if you need to return to a previous Peridot image.

Changing `POSTGRES_DB`, `POSTGRES_USER`, or `POSTGRES_PASSWORD` after the
PostgreSQL volume has been initialized does not change the existing database
credentials. Update the role and database explicitly, or use a new volume for a
fresh installation.

## Features

- Self-hosted catalog with music, audiobooks, podcast episodes, playlists,
  likes, quick picks, metadata enrichment, and artwork caching.
- Offline playback and saved downloads for web, desktop, and Android clients.
- Trusted built-in connectors for local folders, Jellyfin, Torznab, qBittorrent,
  MusicBrainz, Discogs, and Spotify playlist exports.

## Concepts

### Files, data, and hosting

Peridot does not host or download audio files by itself.

### Media

A media item is not a file. It can be a music track, an audiobook, or a podcast
episode. One media item can have multiple playable copies from different
sources. If one source is unavailable, Peridot can use another copy.

### Library source

A reachable location that provides raw audio files, such as a local folder or a
Jellyfin library.

### Download client

An external transfer client, such as qBittorrent. Download clients are not
library sources. Each client stores the destination library source for files it
completes.

### Metadata provider

An external service that supplies metadata such as artists, albums, releases,
and artwork. Peridot supports MusicBrainz and Discogs with user-provided
credentials.

### Connectors

Connectors are trusted built-ins with explicit roles:

- Library source: folder and Jellyfin.
- Release indexer: Torznab.
- Download client: qBittorrent.
- Metadata provider: MusicBrainz and Discogs.
- Playlist imports: Spotify Exportify files.

### Tasks

Durable tasks run scans, metadata matching, catalog projection, artwork
retrieval, and release imports. Active and terminal task state is available in
Settings → Tasks.
