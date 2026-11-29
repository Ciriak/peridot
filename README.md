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
     postgres:
       image: postgres:17-alpine
       restart: unless-stopped
       environment:
         POSTGRES_DB: ${POSTGRES_DB:-peridotdb}
         POSTGRES_USER: ${POSTGRES_USER:-peridot}
         POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-peridotpassword}
       healthcheck:
         test: ["CMD-SHELL", "pg_isready -U $$POSTGRES_USER -d $$POSTGRES_DB"]
       volumes:
         - postgres-data:/var/lib/postgresql/data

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
         - peridot-data:/data
         - ./music:/music:ro

   volumes:
     peridot-data:
     postgres-data:
   ```

   Create `.env` beside the Compose file:

   ```sh
   POSTGRES_DB=peridotdb
   POSTGRES_USER=peridot
   POSTGRES_PASSWORD=peridotpassword
   ```

   Change the password before exposing Peridot publicly. `beta` and `dev`
   image channels are also available.

2. **Start it**

   ```sh
   docker compose up -d
   ```

3. **Open Peridot**

   Go to **http://YOUR_SERVER_IP:17430** in your browser.

## Updates and database backups

Peridot checks the public GitHub repository automatically every six hours.
Settings → Server shows when a newer image is available. To apply it:

```sh
docker compose pull postgres peridot
docker compose up -d
```

`postgres-data` stores PostgreSQL. `/data` stores artwork, logs, and the
credential-encryption key.

Back up PostgreSQL before updating:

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

Existing SQLite data is not migrated.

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
