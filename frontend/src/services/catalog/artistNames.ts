const aliases = [
  ['アカラ カイ', 'Akala Kai', 'アカラカイ'],
  ['初音ミク', 'Hatsune Miku'],
  ['ヨルシカ', 'Yorushika'],
  ['プロジェクトセカイ カラフルステージ!', 'Project SEKAI COLORFUL STAGE!'],
];

const officialChannels = [
  { id: 'UCJwGWV914kBlV4dKRn7AEFA', handle: '@HatsuneMiku', name: 'Hatsune Miku' },
  { id: 'UCe9E4DHzbiLrkGMkkS36phg', name: 'アカラ カイ' },
];

export function officialArtistChannel(name: string) {
  return officialChannels.find(channel => matchesArtistName(name, channel.name) ||
    normalizeCatalogName(name) === normalizeCatalogName(channel.handle ?? channel.id) || name === channel.id);
}

export const isYouTubeChannelId = (id: string) => /^UC[A-Za-z0-9_-]{22}$/.test(id);

export function normalizeCatalogName(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function artistSearchNames(name: string): string[] {
  const key = normalizeCatalogName(name);
  const known = aliases.find(group => group.some(alias => normalizeCatalogName(alias) === key)) ?? [];
  return [name, ...known.filter(alias => normalizeCatalogName(alias) !== key)];
}

export function matchesArtistName(credit: string, name: string) {
  const accepted = artistSearchNames(name).map(normalizeCatalogName);
  const parts = credit.split(/\s*[／/]\s*/).map(normalizeCatalogName);
  return accepted.includes(normalizeCatalogName(credit))
    || (parts.length > 1 && parts.every(part => accepted.includes(part)));
}
