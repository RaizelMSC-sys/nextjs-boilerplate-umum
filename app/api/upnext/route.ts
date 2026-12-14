import { NextResponse } from 'next/server';
import { getYTMusic } from '@/lib/ytmusicClient';
import type { ArtistRef, ThumbnailRef, Track } from '@/lib/types';
import {
  getPrimaryArtistId,
  getPrimaryArtistName,
  getTrackSignature,
  normalizeTextKey,
  normalizeTrack,
  parseDurationToSeconds,
  rankAndDiversifyTracks,
  shuffleArray,
} from '@/lib/trackUtils';

interface RadioRequest {
  videoId: string;
  seedId?: string;
  seedTitle?: string;
  seedArtist?: string;
  seedArtistId?: string;
  excludeIds?: string[];
  excludeSignatures?: string[];
  recentArtists?: string[];
  limit?: number;
}

interface RawNextResult {
  tracks: Track[];
  relatedBrowseId?: string;
  seedArtistId?: string;
}

async function ensureInitialized(): Promise<Awaited<ReturnType<typeof getYTMusic>>> {
  return getYTMusic();
}

async function callConstructRequest(
  endpoint: string,
  body: Record<string, unknown> = {},
  query: Record<string, string> = {}
): Promise<any> {
  const ytmusic = await ensureInitialized();
  const client = ytmusic as unknown as {
    constructRequest: (
      endpoint: string,
      body?: Record<string, unknown>,
      query?: Record<string, string>
    ) => Promise<any>;
  };
  return client.constructRequest(endpoint, body, query);
}

function isValidVideoId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(id);
}

function parseRunsText(node: any): string {
  const runs = node?.runs;
  if (!Array.isArray(runs)) return '';
  return runs.map((r: any) => (typeof r?.text === 'string' ? r.text : '')).join('').trim();
}

function parseArtistsFromByline(bylineNode: any, fallbackNode?: any): ArtistRef[] {
  const runs = Array.isArray(bylineNode?.runs) ? bylineNode.runs : [];
  const artists: ArtistRef[] = [];
  const seen = new Set<string>();

  for (const run of runs) {
    const text = typeof run?.text === 'string' ? run.text.trim() : '';
    if (!text) continue;
    const pageType =
      run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs
        ?.browseEndpointContextMusicConfig?.pageType;
    const browseId = run?.navigationEndpoint?.browseEndpoint?.browseId;

    if (pageType === 'MUSIC_PAGE_TYPE_ARTIST' && typeof browseId === 'string') {
      const key = text.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        artists.push({ name: text, artistId: browseId });
      }
    }
  }

  // Fallback: take text runs before the first bullet "•"
  if (artists.length === 0) {
    const sourceRuns = runs.length > 0 ? runs : Array.isArray(fallbackNode?.runs) ? fallbackNode.runs : [];
    const collected: string[] = [];
    for (const run of sourceRuns) {
      const text = typeof run?.text === 'string' ? run.text.trim() : '';
      if (!text) continue;
      if (text.includes('•') || text.includes('·')) break;
      if (text === '&' || text === ',' || /^feat\.?$/i.test(text) || /^ft\.?$/i.test(text)) continue;
      if (/\bviews?\b|\blikes?\b|\bplays?\b/i.test(text)) break;
      collected.push(text);
    }
    for (const name of collected) {
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        artists.push({ name });
      }
    }
  }

  return artists.length > 0 ? artists : [{ name: 'Unknown Artist' }];
}

function parseThumbnailsArray(thumbNode: any): ThumbnailRef[] {
  const list = thumbNode?.thumbnails;
  if (!Array.isArray(list)) return [];
  return list
    .filter((t: any) => typeof t?.url === 'string' && t.url.startsWith('http'))
    .map((t: any) => ({
      url: t.url,
      width: typeof t.width === 'number' ? t.width : 544,
      height: typeof t.height === 'number' ? t.height : 544,
    }));
}

function parsePanelVideoRenderer(renderer: any): Track | null {
  if (!renderer || typeof renderer !== 'object') return null;
  const videoId = renderer.videoId;
  if (!isValidVideoId(videoId)) return null;

  const name = parseRunsText(renderer.title);
  if (!name) return null;

  const artist = parseArtistsFromByline(renderer.longBylineText, renderer.shortBylineText);
  const thumbnails = parseThumbnailsArray(renderer.thumbnail);
  const duration = parseDurationToSeconds(parseRunsText(renderer.lengthText));

  const isExplicit = Array.isArray(renderer.badges)
    ? renderer.badges.some(
        (b: any) =>
          b?.musicInlineBadgeRenderer?.icon?.iconType === 'MUSIC_EXPLICIT_BADGE'
      )
    : undefined;

  const track: Track = { videoId, name, artist, thumbnails };
  if (duration !== undefined) track.duration = duration;
  if (isExplicit) track.isExplicit = true;
  return track;
}

async function fetchRadioFromNext(videoId: string): Promise<RawNextResult> {
  if (!isValidVideoId(videoId)) return { tracks: [] };

  try {
    const data = await callConstructRequest('next', {
      videoId,
      playlistId: `RDAMVM${videoId}`,
      isAudioOnly: true,
    });

    const tabs =
      data?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
        ?.watchNextTabbedResultsRenderer?.tabs;

    const panelContents =
      tabs?.[0]?.tabRenderer?.content?.musicQueueRenderer?.content?.playlistPanelRenderer?.contents;

    const tracks: Track[] = [];
    let seedArtistId: string | undefined;

    if (Array.isArray(panelContents)) {
      for (let i = 0; i < panelContents.length; i++) {
        const renderer = panelContents[i]?.playlistPanelVideoRenderer;
        if (!renderer) continue;
        const parsed = parsePanelVideoRenderer(renderer);
        if (!parsed) continue;
        if (parsed.videoId === videoId) {
          seedArtistId = getPrimaryArtistId(parsed);
          continue;
        }
        tracks.push(parsed);
      }
    }

    let relatedBrowseId: string | undefined;
    if (Array.isArray(tabs)) {
      for (const tab of tabs) {
        const endpoint = tab?.tabRenderer?.endpoint?.browseEndpoint;
        const pageType =
          endpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig
            ?.pageType;
        if (pageType === 'MUSIC_PAGE_TYPE_TRACK_RELATED' && typeof endpoint?.browseId === 'string') {
          relatedBrowseId = endpoint.browseId;
          break;
        }
      }
    }

    // If raw parsing got empty tracks, fallback to ytmusic.getUpNexts
    if (tracks.length === 0) {
      const ytmusic = await ensureInitialized();
      const legacy = await ytmusic.getUpNexts(videoId).catch(() => []);
      for (const item of legacy || []) {
        const norm = normalizeTrack(item);
        if (norm && norm.videoId !== videoId) tracks.push(norm);
      }
    }

    return { tracks, relatedBrowseId, seedArtistId };
  } catch (err) {
    console.warn('constructRequest next failed, falling back to getUpNexts:', err);
    try {
      const ytmusic = await ensureInitialized();
      const legacy = await ytmusic.getUpNexts(videoId);
      const tracks = (legacy || [])
        .map((item) => normalizeTrack(item))
        .filter((t): t is Track => Boolean(t && t.videoId !== videoId));
      return { tracks };
    } catch {
      return { tracks: [] };
    }
  }
}

function extractRelatedFromBrowse(data: any): {
  tracks: Track[];
  similarArtists: Array<{ name: string; artistId: string }>;
  playlistIds: string[];
} {
  const tracks: Track[] = [];
  const similarArtists: Array<{ name: string; artistId: string }> = [];
  const playlistIds: string[] = [];
  const seenArtists = new Set<string>();
  const seenPlaylists = new Set<string>();

  const walk = (node: any, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 24) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }

    if (node.musicResponsiveListItemRenderer) {
      const item = node.musicResponsiveListItemRenderer;
      const vid =
        item?.playlistItemData?.videoId ||
        item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
          ?.playNavigationEndpoint?.watchEndpoint?.videoId;
      if (isValidVideoId(vid)) {
        const flexCols = Array.isArray(item.flexColumns) ? item.flexColumns : [];
        const title = parseRunsText(flexCols[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
        const artistRuns = flexCols[1]?.musicResponsiveListItemFlexColumnRenderer?.text;
        const artist = parseArtistsFromByline(artistRuns);
        const thumbnails = parseThumbnailsArray(
          item?.thumbnail?.musicThumbnailRenderer?.thumbnail
        );
        if (title) {
          tracks.push({ videoId: vid, name: title, artist, thumbnails });
        }
      }
      return;
    }

    if (node.musicTwoRowItemRenderer) {
      const item = node.musicTwoRowItemRenderer;
      const browseEndpoint = item?.navigationEndpoint?.browseEndpoint;
      const pageType =
        browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig
          ?.pageType;
      const browseId = browseEndpoint?.browseId;
      const title = parseRunsText(item?.title);

      if (pageType === 'MUSIC_PAGE_TYPE_ARTIST' && typeof browseId === 'string' && title) {
        if (!seenArtists.has(browseId)) {
          seenArtists.add(browseId);
          similarArtists.push({ name: title, artistId: browseId });
        }
      } else if (
        pageType === 'MUSIC_PAGE_TYPE_PLAYLIST' &&
        typeof browseId === 'string' &&
        !seenPlaylists.has(browseId)
      ) {
        seenPlaylists.add(browseId);
        playlistIds.push(browseId);
      } else {
        const watchVideoId = item?.navigationEndpoint?.watchEndpoint?.videoId;
        if (isValidVideoId(watchVideoId) && title) {
          const artist = parseArtistsFromByline(item?.subtitle);
          const thumbnails = parseThumbnailsArray(
            item?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail
          );
          tracks.push({ videoId: watchVideoId, name: title, artist, thumbnails });
        }
      }
      return;
    }

    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') {
        walk(value, depth + 1);
      }
    }
  };

  walk(data, 0);
  return { tracks, similarArtists, playlistIds };
}

async function fetchRelatedTab(browseId: string) {
  try {
    const data = await callConstructRequest('browse', { browseId });
    return extractRelatedFromBrowse(data);
  } catch (err) {
    console.warn('Related browse failed:', err);
    return { tracks: [], similarArtists: [], playlistIds: [] };
  }
}

async function buildSmartRadio(req: RadioRequest): Promise<{
  tracks: Track[];
  sources: string[];
}> {
  const ytmusic = await ensureInitialized();

  const limit = Math.max(5, Math.min(25, req.limit ?? 18));
  const excludeIds = new Set((req.excludeIds || []).filter(isValidVideoId));
  excludeIds.add(req.videoId);
  const excludeSigs = new Set((req.excludeSignatures || []).filter(Boolean));
  const recentArtists = (req.recentArtists || []).filter(Boolean);

  const candidates: Array<{ track: Track; priority: number }> = [];
  const sources: string[] = [];
  const discoveredArtists = new Map<string, string>(); // artistId -> name
  const seedArtistKey = req.seedArtist ? normalizeTextKey(req.seedArtist) : '';

  // Helper to check how many fresh unique songs we currently have
  const countFreshUnique = () => {
    const seen = new Set<string>();
    const artistSet = new Set<string>();
    for (const c of candidates) {
      if (excludeIds.has(c.track.videoId)) continue;
      const sig = getTrackSignature(c.track);
      if (sig !== '::' && excludeSigs.has(sig)) continue;
      const key = sig !== '::' ? sig : c.track.videoId;
      if (!seen.has(key)) {
        seen.add(key);
        const ak = normalizeTextKey(getPrimaryArtistName(c.track));
        if (ak) artistSet.add(ak);
      }
    }
    return { uniqueCount: seen.size, uniqueArtists: artistSet.size };
  };

  // Source 1 & 2: Current track RDAMVM radio + original seed track RDAMVM radio (if different)
  const nextTasks: Promise<RawNextResult>[] = [fetchRadioFromNext(req.videoId)];
  const hasSeparateSeed = Boolean(
    req.seedId && isValidVideoId(req.seedId) && req.seedId !== req.videoId
  );
  if (hasSeparateSeed) {
    nextTasks.push(fetchRadioFromNext(req.seedId!));
  }

  const nextResults = await Promise.all(nextTasks);
  const currentNext = nextResults[0];
  const seedNext = nextResults[1];

  if (currentNext.tracks.length > 0) {
    sources.push('upnext_current');
    for (let i = 0; i < currentNext.tracks.length; i++) {
      const t = currentNext.tracks[i];
      candidates.push({ track: t, priority: 10 - i * 0.12 });
      const aid = getPrimaryArtistId(t);
      if (aid && !discoveredArtists.has(aid)) {
        discoveredArtists.set(aid, getPrimaryArtistName(t));
      }
    }
  }

  if (seedNext?.tracks.length) {
    sources.push('upnext_seed');
    for (let i = 0; i < seedNext.tracks.length; i++) {
      const t = seedNext.tracks[i];
      candidates.push({ track: t, priority: 9.2 - i * 0.12 });
      const aid = getPrimaryArtistId(t);
      if (aid && !discoveredArtists.has(aid)) {
        discoveredArtists.set(aid, getPrimaryArtistName(t));
      }
    }
  }

  let { uniqueCount, uniqueArtists } = countFreshUnique();

  // Source 3: YouTube Music "Related" tab (similar songs, similar artists, related genre playlists)
  const relatedBrowseId = seedNext?.relatedBrowseId || currentNext.relatedBrowseId;
  const relatedSimilarArtists: Array<{ name: string; artistId: string }> = [];
  const relatedPlaylistIds: string[] = [];

  if (relatedBrowseId && (uniqueCount < limit || uniqueArtists < 5)) {
    const related = await fetchRelatedTab(relatedBrowseId);
    if (related.tracks.length > 0) {
      sources.push('related_tab');
      for (const t of related.tracks) {
        candidates.push({ track: t, priority: 8.6 });
      }
    }
    relatedSimilarArtists.push(...related.similarArtists);
    relatedPlaylistIds.push(...related.playlistIds);
    ({ uniqueCount, uniqueArtists } = countFreshUnique());
  }

  // Source 4: Similar artists' top songs (strictly genre-adjacent!)
  const primaryArtistId =
    req.seedArtistId || seedNext?.seedArtistId || currentNext.seedArtistId;

  if (uniqueCount < limit || uniqueArtists < 4) {
    const similarPool: Array<{ name: string; artistId: string }> = [...relatedSimilarArtists];

    if (primaryArtistId && primaryArtistId.startsWith('UC')) {
      try {
        const artistData = await ytmusic.getArtist(primaryArtistId);
        if (Array.isArray(artistData?.similarArtists)) {
          for (const sim of artistData.similarArtists) {
            if (sim?.artistId && sim?.name) {
              similarPool.push({ name: sim.name, artistId: sim.artistId });
            }
          }
        }
      } catch {
        // Ignore artist lookup failures
      }
    }

    // Deduplicate similar artists and drop the seed artist so we broaden the genre
    const uniqueSimilar = Array.from(
      new Map(similarPool.map((a) => [a.artistId, a])).values()
    ).filter((a) => normalizeTextKey(a.name) !== seedArtistKey);

    const pickedSimilar = shuffleArray(uniqueSimilar).slice(0, 3);
    if (pickedSimilar.length > 0) {
      sources.push('similar_artists');
      const simResults = await Promise.all(
        pickedSimilar.map((sim) =>
          ytmusic.getArtist(sim.artistId).catch(() => null)
        )
      );
      for (const simArtist of simResults) {
        if (!simArtist?.topSongs?.length) continue;
        for (const song of shuffleArray(simArtist.topSongs).slice(0, 5)) {
          const norm = normalizeTrack(song);
          if (norm) candidates.push({ track: norm, priority: 8.0 });
        }
      }
    }

    ({ uniqueCount, uniqueArtists } = countFreshUnique());
  }

  // Source 5: Related playlist from Related tab (curated same-genre playlist)
  if (uniqueCount < limit && relatedPlaylistIds.length > 0) {
    const pickedPlId = relatedPlaylistIds[Math.floor(Math.random() * Math.min(3, relatedPlaylistIds.length))];
    try {
      const playlist = await ytmusic.getPlaylistVideos(pickedPlId);
      if (Array.isArray(playlist) && playlist.length > 0) {
        sources.push('related_playlist');
        for (const item of shuffleArray(playlist).slice(0, 12)) {
          const norm = normalizeTrack(item);
          if (norm) candidates.push({ track: norm, priority: 7.4 });
        }
      }
    } catch {
      // Ignore playlist fetch errors
    }
    ({ uniqueCount } = countFreshUnique());
  }

  // Source 6: Final fallback search using discovered same-genre artist names (never just looping seed song)
  if (uniqueCount < Math.min(8, limit)) {
    const fallbackArtistList = shuffleArray(
      Array.from(discoveredArtists.values()).filter(
        (name) => name !== 'Unknown Artist' && normalizeTextKey(name) !== seedArtistKey
      )
    );
    const searchQuery =
      fallbackArtistList[0] ||
      (req.seedArtist && req.seedArtist !== 'Unknown Artist'
        ? `${req.seedArtist} similar`
        : req.seedTitle || '');

    if (searchQuery) {
      try {
        const searchResults = await ytmusic.searchSongs(searchQuery);
        if (Array.isArray(searchResults) && searchResults.length > 0) {
          sources.push('search_fallback');
          for (const song of shuffleArray(searchResults).slice(0, 12)) {
            const norm = normalizeTrack(song);
            if (norm) candidates.push({ track: norm, priority: 6.5 });
          }
        }
      } catch {
        // Ignore search fallback error
      }
    }
  }

  const tracks = rankAndDiversifyTracks(candidates, {
    excludeIds,
    excludeSignatures: excludeSigs,
    recentArtists,
    seedTitle: req.seedTitle,
    limit,
    maxPerArtist: 2,
  });

  return { tracks, sources };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Partial<RadioRequest>;
    if (!body?.videoId || !isValidVideoId(body.videoId)) {
      return NextResponse.json({ error: 'Valid videoId required' }, { status: 400 });
    }

    const result = await buildSmartRadio({
      videoId: body.videoId,
      seedId: body.seedId,
      seedTitle: body.seedTitle,
      seedArtist: body.seedArtist,
      seedArtistId: body.seedArtistId,
      excludeIds: Array.isArray(body.excludeIds) ? body.excludeIds.slice(-120) : [],
      excludeSignatures: Array.isArray(body.excludeSignatures)
        ? body.excludeSignatures.slice(-120)
        : [],
      recentArtists: Array.isArray(body.recentArtists) ? body.recentArtists.slice(-8) : [],
      limit: typeof body.limit === 'number' ? body.limit : 18,
    });

    return NextResponse.json(
      {
        tracks: result.tracks,
        sources: result.sources,
        count: result.tracks.length,
      },
      {
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch (error) {
    console.error('UpNext POST error:', error);
    return NextResponse.json({ error: String(error), tracks: [] }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');

  if (!id) return NextResponse.json({ error: 'ID required' }, { status: 400 });
  if (!isValidVideoId(id)) return NextResponse.json([]);

  try {
    const excludeParam = searchParams.get('exclude') || '';
    const excludeIds = excludeParam
      .split(',')
      .map((s) => s.trim())
      .filter(isValidVideoId);

    const result = await buildSmartRadio({
      videoId: id,
      seedId: searchParams.get('seedId') || undefined,
      seedTitle: searchParams.get('title') || undefined,
      seedArtist: searchParams.get('artist') || undefined,
      seedArtistId: searchParams.get('artistId') || undefined,
      excludeIds,
      limit: Number(searchParams.get('limit')) || 18,
    });

    return NextResponse.json(result.tracks, {
      headers: {
        'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600',
      },
    });
  } catch (error) {
    console.error('UpNext GET error:', error);
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
