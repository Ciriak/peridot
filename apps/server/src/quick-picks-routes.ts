import type {
  QuickPickListResponse,
  QuickPickItemResponse,
  RecordMediaPlayResponse,
} from "@peridot/contracts";
import type { FastifyInstance } from "fastify";
import type { CatalogService } from "./catalog.js";
import type { Database } from "./database.js";
import { canonicalMedia } from "./media-resolver.js";
import { sendError } from "./http.js";
import { message } from "./messages.js";
import type { PlaybackTokenService } from "./playback-tokens.js";
import { materializePlaylist, summaryFromDetail } from "./playlist-routes.js";
import { hiddenPlaylistIds } from "./playlist-visibility.js";
import { rankQuickPicks } from "./quick-picks.js";

export async function registerQuickPickRoutes(
  app: FastifyInstance,
  database: Database,
  catalog: CatalogService,
  playbackTokens: PlaybackTokenService,
) {
  app.post<{ Params: { id: string } }>(
    "/api/media/:id/plays",
    async (request, reply) => {
      const media = await canonicalMedia(database, request.params.id);
      if (!media?.available) {
        return sendError(
          reply,
          404,
          "media_not_found",
          "Available media not found",
          message("api.message.trackNotFound"),
        );
      }
      const event = await database.orm.public.MediaPlayEvent.create({
        userId: request.authenticatedUser!.id,
        mediaId: media.id,
      });
      const response: RecordMediaPlayResponse = {
        mediaId: event.mediaId,
        playedAt: event.playedAt.toISOString(),
      };
      return reply.code(201).send(response);
    },
  );

  app.get(
    "/api/quick-picks",
    async (request): Promise<QuickPickListResponse> => {
      const userId = request.authenticatedUser!.id;
      const [events, playlistEvents, hiddenPlaylistIdSet] = await Promise.all([
        database.orm.public.MediaPlayEvent.where({ userId })
          .include("media")
          .all(),
        database.orm.public.PlaylistPlayEvent.where({ userId })
          .include("playlist")
          .all(),
        hiddenPlaylistIds(database, userId),
      ]);
      const eventTrackIds = [...new Set(events.map((event) => event.mediaId))];
      let projectionRows = eventTrackIds.length
        ? await database.orm.public.CatalogMedia.where((track) =>
            track.id.in(eventTrackIds),
          ).all()
        : [];
      const projectedIds = new Set(projectionRows.map((track) => track.id));
      const missingProjectionIds = eventTrackIds.filter(
        (mediaId) => !projectedIds.has(mediaId),
      );
      for (const mediaId of missingProjectionIds) {
        await catalog.reindexMedia(mediaId, "source");
      }
      if (missingProjectionIds.length) {
        projectionRows = await database.orm.public.CatalogMedia.where((track) =>
          track.id.in(eventTrackIds),
        ).all();
      }
      const projectedTracks = new Map(
        projectionRows.map((track) => [track.id, track]),
      );
      const enrichedEvents = events.map((event) => {
        const projected = projectedTracks.get(event.mediaId);
        return {
          ...event,
          media: {
            ...event.media,
            album: projected?.album ?? event.media.album,
            albumArtist: projected?.albumArtist || null,
            albumId: projected?.albumId ?? null,
          },
        };
      });
      const ranked = rankQuickPicks(
        enrichedEvents,
        new Date(),
        undefined,
        playlistEvents.filter(
          (event) => !hiddenPlaylistIdSet.has(event.playlistId),
        ),
      );
      const mediaIds = ranked.flatMap((item) =>
        item.kind === "media" ? [item.mediaId] : [],
      );
      const tracks = new Map(
        (await catalog.resolveMedia(mediaIds, userId)).items.map((track) => [
          track.id,
          track,
        ]),
      );
      const albumTrackIds = new Map(
        enrichedEvents.flatMap((event) =>
          event.media.albumId
            ? [[event.media.albumId, event.media.id] as const]
            : [],
        ),
      );
      const playlists = new Map(
        playlistEvents.map((event) => [event.playlist.id, event.playlist]),
      );
      const items: QuickPickItemResponse[] = [];
      for (const item of ranked) {
        if (item.kind === "media") {
          const media = tracks.get(item.mediaId);
          if (media) items.push({ ...item, media });
          continue;
        }
        if (item.kind === "playlist") {
          const playlist = playlists.get(item.playlistId);
          if (!playlist) continue;
          const detail = await materializePlaylist(
            database,
            playbackTokens,
            userId,
            playlist,
          );
          items.push({
            ...item,
            title: detail.name,
            playlist: summaryFromDetail(detail),
          });
          continue;
        }
        const { albumId } = item;
        let album = await catalog.album(albumId, userId);
        const representativeTrackId = albumTrackIds.get(albumId);
        if (!album && representativeTrackId) {
          await catalog.reindexMedia(representativeTrackId, "source");
          album = await catalog.album(albumId, userId);
        }
        if (album) {
          items.push({
            ...item,
            title: album.title,
            artist: album.artist,
            album,
          });
        }
      }
      return {
        items,
      };
    },
  );
}
