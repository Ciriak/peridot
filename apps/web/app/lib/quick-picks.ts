import type { QuickPickItemResponse } from "@peridot/contracts";

export type ResolvedQuickPickItem = QuickPickItemResponse;

export function quickPickArtistNames(
  item: ResolvedQuickPickItem,
): readonly string[] {
  if (item.kind === "media") return item.media.artists;
  if (item.kind === "album") return item.album.artists;
  return [];
}

export function resolveQuickPicks(
  items: readonly QuickPickItemResponse[],
): ResolvedQuickPickItem[] {
  return [...items];
}
