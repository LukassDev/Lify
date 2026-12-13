import { useEffect, useState } from 'react';
import { ArtworkImage } from './ArtworkImage';
import { findCreditedArtist } from '@/services/catalog/libraryCollections';
import { catalog, type CatalogArtist } from '@/services/catalog';
import type { ListeningStats } from '@/features/stats/stats';

type RankedArtist = ListeningStats['artists'][number];

export function useStatsArtist(artist?: RankedArtist) {
  const { name, videoId, artistId } = artist ?? {};
  const key = JSON.stringify([name, artistId, videoId]);
  const [lookup, setLookup] = useState<{ key: string; profile: CatalogArtist }>();
  useEffect(() => {
    if (!name) return;
    let active = true;
    void findCreditedArtist(name, videoId, artistId).then(async profile => {
      if (!profile || !active) return;
      if (profile.imageUrl) setLookup({ key, profile });
      const page = await catalog.getArtist(profile.id).catch(() => null);
      if (active) setLookup({ key, profile: {
        ...profile, handle: page?.handle ?? profile.handle, imageUrl: page?.bannerUrl ?? page?.imageUrl ?? profile.imageUrl,
      } });
    }).catch(() => {});
    return () => { active = false; };
  }, [key, name, videoId, artistId]);
  return lookup?.key === key ? lookup.profile : undefined;
}

export function ArtistAvatar({ uri, size }: { uri?: string | null; size: number }) {
  return <ArtworkImage uri={uri} placeholderIcon="person"
    style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#343947' }} />;
}

