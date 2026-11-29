export function releaseIndexerFaviconUrl(
  value: string | null | undefined,
): string | null {
  const indexerUrl = value?.trim();
  if (!indexerUrl) return null;
  try {
    const parsed = new URL(indexerUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return new URL("/favicon.ico", parsed.origin).href;
  } catch {
    return null;
  }
}
