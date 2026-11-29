import type { Database } from "./database.js";

export async function hiddenPlaylistIds(
  database: Database,
  userId: string,
): Promise<Set<string>> {
  const accounts = await database.orm.public.PlaylistAccount.where({
    userId,
    kind: "spotify-export",
  }).all();
  if (!accounts.length) return new Set();

  const enabledAccounts = new Set(
    accounts
      .filter((account) => account.enabled === 1)
      .map((account) => account.id),
  );
  const links = await database.orm.public.PlaylistLink.where((link) =>
    link.accountId.in(accounts.map((account) => account.id)),
  ).all();

  return new Set(
    links.flatMap((link) =>
      link.enabled === 1 && enabledAccounts.has(link.accountId)
        ? []
        : [link.playlistId],
    ),
  );
}

export async function playlistIsHidden(
  database: Database,
  userId: string,
  playlistId: string,
): Promise<boolean> {
  const link = await database.orm.public.PlaylistLink.first({ playlistId });
  if (!link) return false;
  const account = await database.orm.public.PlaylistAccount.first({
    id: link.accountId,
    userId,
    kind: "spotify-export",
  });
  return Boolean(account && (account.enabled !== 1 || link.enabled !== 1));
}
