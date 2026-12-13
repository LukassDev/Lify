/** Placeholder labels are not artist credits and must remain eligible for repair. */
export function isMissingArtist(value: string | null | undefined): boolean {
  const normalized = value?.trim().toLocaleLowerCase() ?? '';
  return !normalized || normalized === 'unknown artist' || normalized === 'artista desconhecido';
}

/** Individual artist credits from the catalog's common collaboration formats. */
export function splitArtistCredits(value: string | null | undefined): string[] {
  const seen = new Set<string>();
  return (value ?? '').split(/,\s*|;\s*|\/\s*|\s+(?:feat\.?|ft\.?|with|&)\s+/i)
    .map((name) => name.trim())
    .filter((name) => {
      const key = name.normalize('NFKC').toLocaleLowerCase();
      if (!name || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
