import type { ArtistRef, ThumbnailRef, Track } from './types';

const NOISE_PARENS_REGEX =
  /[\(\[\{]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric(?:s)?(?:\s*video)?|visualizer|mv|pv)|lyric(?:s)?(?:\s*video)?|audio(?:\s*only)?|music\s*video|m\/v|hd|hq|4k|8k|remaster(?:ed)?(?:\s*\d{4})?|explicit|clean|prod\.?[^\)\]\}]*|ft\.?[^\)\]\}]*|feat\.?[^\)\]\}]*|with\s+[^\)\]\}]*|live[^\)\]\}]*|ver(?:sion)?\.?[^\)\]\}]*|alternate\s*(?:version|mix|take)|extended\s*(?:version|mix)|acoustic\s*(?:version)?|special\s*edition|deluxe\s*edition|radio\s*edit|single\s*version|album\s*version|original\s*mix|bonus\s*track)\s*[\)\]\}]/gi;

const INLINE_FEAT_REGEX = /\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i;

const TRAILING_NOISE_SUFFIX_REGEX =
  /\s*(?:[-–—|•·]\s*)(?:official\s*(?:music\s*)?(?:video|audio|lyric(?:s)?(?:\s*video)?|visualizer|mv|pv)|lyric(?:s)?(?:\s*video)?|audio(?:\s*only)?|music\s*video|m\/v|hd|hq|4k|8k|remaster(?:ed)?(?:\s*\d{4})?|full\s*song|topic|vevo)\s*$/i;

const JUNK_TITLE_REGEX =
  /\b(?:full\s*album|1\s*hour|2\s*hours?|3\s*hours?|10\s*hours?|non\s*-?\s*stop|megamix|compilation|playlist\s*mix|karaoke|instrumental\s*cover|backing\s*track|tutorial|piano\s*lesson|guitar\s*lesson|drum\s*cover|reaction|review|behind\s*the\s*scenes|interview|podcast|trailer|teaser|shorts?)\b/i;

const ALTERED_VERSION_REGEX =
  /\b(?:slowed(?:\s*(?:\+|&|and)\s*reverb)?|sped\s*up|nightcore|daycore|8d\s*audio|bass\s*boosted|chipmunk|reverb\s*version|looped)\b/i;

const NON_ARTIST_TEXT_REGEX =
  /^(?:song|video|single|album|ep|views?|likes?|subscribers?|•|·|-|–|—|&|,|feat\.?|ft\.?|x)$/i;

const DURATION_MIN_SECONDS = 45;
const DURATION_MAX_SECONDS = 600; // 10 minutes max for radio auto-play

export function parseDurationToSeconds(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.toLowerCase() === 'unknown') return undefined;
    if (/^\d+$/.test(trimmed)) {
      const n = parseInt(trimmed, 10);
      return n > 0 ? n : undefined;
    }
    const parts = trimmed.split(':').map((p) => parseInt(p, 10));
    if (parts.length >= 2 && parts.length <= 3 && parts.every((n) => Number.isFinite(n) && n >= 0)) {
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
  }
  return undefined;
}

export function normalizeArtists(raw: unknown): ArtistRef[] {
  if (!raw) return [{ name: 'Unknown Artist' }];

  if (typeof raw === 'string') {
    const cleaned = raw.trim();
    if (!cleaned || cleaned.toLowerCase() === 'unknown') {
      return [{ name: 'Unknown Artist' }];
    }
    const split = cleaned
      .split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|•|·)\s*/i)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !NON_ARTIST_TEXT_REGEX.test(s) && !/\bviews?\b|\blikes?\b/i.test(s));
    return split.length > 0 ? split.map((name) => ({ name })) : [{ name: cleaned }];
  }

  if (Array.isArray(raw)) {
    const result: ArtistRef[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      if (!item) continue;
      if (typeof item === 'string') {
        const name = item.trim();
        if (name && !seen.has(name.toLowerCase())) {
          seen.add(name.toLowerCase());
          result.push({ name });
        }
      } else if (typeof item === 'object') {
        const rec = item as { name?: unknown; text?: unknown; artistId?: unknown; browseId?: unknown };
        const name = typeof rec.name === 'string' ? rec.name.trim() : typeof rec.text === 'string' ? rec.text.trim() : '';
        if (!name || NON_ARTIST_TEXT_REGEX.test(name)) continue;
        const rawId = typeof rec.artistId === 'string' ? rec.artistId : typeof rec.browseId === 'string' ? rec.browseId : undefined;
        const key = name.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          result.push(rawId ? { name, artistId: rawId } : { name });
        }
      }
    }
    return result.length > 0 ? result : [{ name: 'Unknown Artist' }];
  }

  if (typeof raw === 'object') {
    const rec = raw as { name?: unknown; artistId?: unknown };
    const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : 'Unknown Artist';
    const artistId = typeof rec.artistId === 'string' && rec.artistId.trim() ? rec.artistId.trim() : undefined;
    return [artistId ? { name, artistId } : { name }];
  }

  return [{ name: 'Unknown Artist' }];
}

export function normalizeThumbnails(rawThumbs: unknown, singleThumb?: unknown): ThumbnailRef[] {
  const result: ThumbnailRef[] = [];

  if (Array.isArray(rawThumbs)) {
    for (const t of rawThumbs) {
      if (t && typeof t === 'object') {
        const rec = t as { url?: unknown; width?: unknown; height?: unknown };
        if (typeof rec.url === 'string' && rec.url.startsWith('http')) {
          result.push({
            url: rec.url,
            width: typeof rec.width === 'number' ? rec.width : 544,
            height: typeof rec.height === 'number' ? rec.height : 544,
          });
        }
      }
    }
  }

  if (result.length === 0 && typeof singleThumb === 'string' && singleThumb.startsWith('http')) {
    result.push({ url: singleThumb, width: 544, height: 544 });
  }

  return result;
}

export function normalizeTrack(raw: unknown): Track | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;

  const videoId = typeof rec.videoId === 'string' ? rec.videoId.trim() : '';
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;

  const rawName =
    typeof rec.name === 'string' && rec.name.trim()
      ? rec.name.trim()
      : typeof rec.title === 'string' && rec.title.trim()
        ? rec.title.trim()
        : '';

  if (!rawName || rawName.toLowerCase() === 'unknown') return null;

  const artistSource = rec.artist ?? rec.artists;
  const artist = normalizeArtists(artistSource);
  const thumbnails = normalizeThumbnails(rec.thumbnails, rec.thumbnail);
  const duration = parseDurationToSeconds(rec.duration);

  const track: Track = {
    videoId,
    name: rawName,
    artist,
    thumbnails,
  };

  if (duration !== undefined) track.duration = duration;
  if (typeof rec.isExplicit === 'boolean') track.isExplicit = rec.isExplicit;

  return track;
}

export function getArtistList(track: Track | null | undefined): ArtistRef[] {
  if (!track?.artist) return [];
  return Array.isArray(track.artist) ? track.artist : [track.artist];
}

export function getArtistNames(track: Track | null | undefined): string {
  const list = getArtistList(track)
    .map((a) => a?.name?.trim())
    .filter((n): n is string => Boolean(n));
  return list.length > 0 ? list.join(', ') : 'Unknown Artist';
}

export function getPrimaryArtistName(track: Track | null | undefined): string {
  const first = getArtistList(track)[0]?.name?.trim();
  return first || 'Unknown Artist';
}

export function getPrimaryArtistId(track: Track | null | undefined): string | undefined {
  for (const a of getArtistList(track)) {
    if (a?.artistId && a.artistId.startsWith('UC')) {
      return a.artistId;
    }
  }
  return undefined;
}

export function cleanTrackTitle(title: string): string {
  if (!title) return '';
  let cleaned = title
    .replace(NOISE_PARENS_REGEX, ' ')
    .replace(INLINE_FEAT_REGEX, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip trailing "- Lyrics", "| Official Audio", etc. (may appear stacked)
  for (let i = 0; i < 3; i++) {
    const next = cleaned.replace(TRAILING_NOISE_SUFFIX_REGEX, '').trim();
    if (next === cleaned) break;
    cleaned = next;
  }

  // Handle "Artist - Title" style video titles only loosely when clearing lyrics;
  // for signatures keep text alphanumeric so different uploads of the same song collide.
  if (!cleaned) cleaned = title.trim();
  return cleaned;
}

export function normalizeTextKey(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function getTrackSignature(track: Track): string {
  const cleanTitle = cleanTrackTitle(track.name);
  let titleKey = normalizeTextKey(cleanTitle);
  const artistName = getPrimaryArtistName(track);
  const artistKey = normalizeTextKey(artistName === 'Unknown Artist' ? '' : artistName);

  // Strip leading "artist - " prefix if a video title embeds the artist name
  if (artistKey && titleKey.startsWith(`${artistKey} `)) {
    const stripped = titleKey.slice(artistKey.length).trim();
    if (stripped.length >= 2) titleKey = stripped;
  }

  return `${titleKey}::${artistKey}`;
}

export function getTitleOnlyKey(track: Track): string {
  return normalizeTextKey(cleanTrackTitle(track.name));
}

export function isJunkRadioCandidate(track: Track, seedTitle?: string): boolean {
  const title = track.name || '';
  if (JUNK_TITLE_REGEX.test(title)) {
    if (!seedTitle || !JUNK_TITLE_REGEX.test(seedTitle)) {
      return true;
    }
  }

  if (ALTERED_VERSION_REGEX.test(title)) {
    if (!seedTitle || !ALTERED_VERSION_REGEX.test(seedTitle)) {
      return true;
    }
  }

  if (typeof track.duration === 'number' && track.duration > 0) {
    if (track.duration < DURATION_MIN_SECONDS || track.duration > DURATION_MAX_SECONDS) {
      return true;
    }
  }

  return false;
}

export interface DiversifyOptions {
  excludeIds?: Iterable<string>;
  excludeSignatures?: Iterable<string>;
  recentArtists?: Iterable<string>;
  seedTitle?: string;
  limit?: number;
  maxPerArtist?: number;
}

export function rankAndDiversifyTracks(
  candidates: Array<{ track: Track; priority: number }>,
  options: DiversifyOptions = {}
): Track[] {
  const excludedIds = new Set<string>();
  if (options.excludeIds) {
    for (const id of options.excludeIds) {
      if (id) excludedIds.add(id);
    }
  }

  const excludedSigs = new Set<string>();
  if (options.excludeSignatures) {
    for (const sig of options.excludeSignatures) {
      if (sig) excludedSigs.add(sig);
    }
  }

  const recentArtistKeys = new Set<string>();
  if (options.recentArtists) {
    for (const name of options.recentArtists) {
      const key = normalizeTextKey(name);
      if (key && key !== 'unknown artist') recentArtistKeys.add(key);
    }
  }

  const limit = options.limit ?? 18;
  const maxPerArtist = options.maxPerArtist ?? 2;

  // Deduplicate candidates keeping highest priority version (prefer tracks with thumbnails & duration & artistId)
  const uniqueMap = new Map<string, { track: Track; score: number; artistKey: string }>();

  for (const { track, priority } of candidates) {
    if (!track?.videoId) continue;
    if (excludedIds.has(track.videoId)) continue;
    if (isJunkRadioCandidate(track, options.seedTitle)) continue;

    const sig = getTrackSignature(track);
    if (sig !== '::' && excludedSigs.has(sig)) continue;

    const artistKey = normalizeTextKey(getPrimaryArtistName(track));
    let qualityBonus = 0;
    if (track.thumbnails.length > 0) qualityBonus += 1.5;
    if (track.duration && track.duration >= 90 && track.duration <= 360) qualityBonus += 1.5;
    if (getPrimaryArtistId(track)) qualityBonus += 1.0;

    // Slight jitter so repeated sessions in the same genre still feel fresh
    const score = priority + qualityBonus + Math.random() * 0.75;
    const dedupeKey = sig !== '::' ? sig : track.videoId;
    const existing = uniqueMap.get(dedupeKey);
    if (!existing || score > existing.score) {
      uniqueMap.set(dedupeKey, { track, score, artistKey });
    }
  }

  const pool = Array.from(uniqueMap.values()).sort((a, b) => b.score - a.score);
  const selected: Track[] = [];
  const selectedArtistCounts = new Map<string, number>();
  const deferred: typeof pool = [];

  let lastArtistKey = '';
  // Pass 1: strongly favor fresh artists & avoid back-to-back same artist
  for (const item of pool) {
    if (selected.length >= limit) break;
    const count = item.artistKey ? selectedArtistCounts.get(item.artistKey) || 0 : 0;
    const isRecent = item.artistKey && recentArtistKeys.has(item.artistKey);
    const isBackToBack = Boolean(item.artistKey && item.artistKey === lastArtistKey);

    if (count >= maxPerArtist || isBackToBack || (isRecent && selected.length < 4)) {
      deferred.push(item);
      continue;
    }

    selected.push(item.track);
    if (item.artistKey) {
      selectedArtistCounts.set(item.artistKey, count + 1);
      lastArtistKey = item.artistKey;
    }
  }

  // Pass 2: fill remaining slots from deferred (still avoiding exact back-to-back when possible)
  const stillDeferred: typeof pool = [];
  for (const item of deferred) {
    if (selected.length >= limit) break;
    const count = item.artistKey ? selectedArtistCounts.get(item.artistKey) || 0 : 0;
    const isBackToBack = Boolean(item.artistKey && item.artistKey === lastArtistKey);
    if (isBackToBack || count >= maxPerArtist + 1) {
      stillDeferred.push(item);
      continue;
    }
    selected.push(item.track);
    if (item.artistKey) {
      selectedArtistCounts.set(item.artistKey, count + 1);
      lastArtistKey = item.artistKey;
    }
  }

  // Pass 3: absolute fallback if pool was tiny
  for (const item of stillDeferred) {
    if (selected.length >= limit) break;
    selected.push(item.track);
  }

  return selected;
}

export function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
