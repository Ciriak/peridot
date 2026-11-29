import type { ExternalMediaReference } from "@peridot/contracts";
import {
  normalizeArtistCredits,
  serializeArtistCredits,
} from "./artist-credits.js";
import type { Database } from "./database.js";
import type { MediaRow } from "./prisma/models.js";

type DatabaseLike = Pick<Database, "orm">;

export async function ensureExternalPlaylistMedia(
  database: DatabaseLike,
  reference: ExternalMediaReference,
): Promise<MediaRow> {
  const provider = reference.provider.trim().toLowerCase();
  const existingMatches = await database.orm.public.Media.where({
    metadataProviderKind: provider,
    metadataExternalTrackId: reference.externalTrackId,
  }).all();
  const existing =
    existingMatches.find((media) => media.available === 1) ??
    existingMatches[0];
  if (existing) return existing;

  const linkedItems = await database.orm.public.PlaylistItem.where({
    externalProvider: provider,
    externalTrackId: reference.externalTrackId,
  }).all();
  let linkedMedia: MediaRow | null = null;
  for (const item of linkedItems) {
    if (!item.mediaId) continue;
    linkedMedia = await database.orm.public.Media.first({ id: item.mediaId });
    if (linkedMedia) break;
  }
  if (linkedMedia) {
    for (const item of linkedItems) {
      if (item.mediaId) continue;
      await database.orm.public.PlaylistItem.where({ id: item.id }).update({
        mediaId: linkedMedia.id,
      });
    }
    return linkedMedia;
  }

  const artists = normalizeArtistCredits([reference.artist]);
  const artist = artists.join(", ");
  const artistCredits = serializeArtistCredits(artists);
  const draft = await database.orm.public.Media.create({
    mediaType: "music",
    mediaTypeOrigin: "external",
    title: reference.title,
    artist,
    artistCredits,
    albumArtist: artist,
    albumArtistCredits: artistCredits,
    album: reference.album,
    durationMs: reference.durationMs,
    available: 0,
    catalogProjectionPending: 0,
  });

  for (const item of linkedItems) {
    if (item.mediaId) continue;
    await database.orm.public.PlaylistItem.where({ id: item.id }).update({
      mediaId: draft.id,
    });
  }

  return draft;
}
