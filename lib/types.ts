export interface ArtistRef {
  name: string;
  artistId?: string;
}

export interface ThumbnailRef {
  url: string;
  width: number;
  height: number;
}

export interface Track {
  videoId: string;
  name: string;
  artist: ArtistRef | ArtistRef[];
  thumbnails: ThumbnailRef[];
  duration?: number;
  isExplicit?: boolean;
}

export interface HistoryItem {
  track: Track;
  playedAt: number;
}

export type RepeatMode = 'off' | 'all' | 'one';
