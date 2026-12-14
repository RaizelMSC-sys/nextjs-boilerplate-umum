import { NextRequest, NextResponse } from 'next/server';
import { cleanTrackTitle, normalizeTextKey } from '@/lib/trackUtils';
import { getYTMusic } from '@/lib/ytmusicClient';

interface LyricWord {
  time: number;
  text: string;
}

interface LyricLine {
  time?: number;
  text: string;
  isBreak?: boolean;
  words?: LyricWord[];
}

interface LrclibRecord {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  instrumental?: boolean;
}

function parseTimestamp(minStr: string, secStr: string): number {
  const minutes = parseInt(minStr, 10);
  const seconds = parseFloat(secStr);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return 0;
  return minutes * 60 + seconds;
}

function parseEnhancedWords(rawText: string, offsetSec: number): {
  cleanText: string;
  words?: LyricWord[];
} {
  const wordRegex = /<(\d+):(\d+(?:\.\d+)?)>\s*([^<]*)/g;
  const words: LyricWord[] = [];
  let match: RegExpExecArray | null;

  while ((match = wordRegex.exec(rawText)) !== null) {
    const time = Math.max(0, parseTimestamp(match[1], match[2]) - offsetSec);
    const token = match[3].replace(/\s+/g, ' ').trim();
    if (token) {
      words.push({ time, text: token });
    }
  }

  const cleanText = rawText.replace(/<\d+:\d+(?:\.\d+)?>/g, '').replace(/\s+/g, ' ').trim();
  return {
    cleanText,
    words: words.length > 0 ? words : undefined,
  };
}

function parseLrc(rawSynced: string): LyricLine[] {
  // Parse global [offset:+/-ms] tag per LRC spec:
  // positive offset shifts lyrics earlier (subtract from timestamp)
  let offsetSec = 0;
  const offsetMatch = rawSynced.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  if (offsetMatch) {
    const ms = parseInt(offsetMatch[1], 10);
    if (Number.isFinite(ms)) offsetSec = ms / 1000;
  }

  const entries: LyricLine[] = [];
  const rawLines = rawSynced.replace(/\r/g, '').split('\n');

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Collect one or more leading [mm:ss.xx] timestamps on the same line
    const timestamps: number[] = [];
    let rest = trimmed;
    while (true) {
      const tsMatch = rest.match(/^\[(\d+):(\d+(?:\.\d+)?)\]/);
      if (!tsMatch) break;
      timestamps.push(Math.max(0, parseTimestamp(tsMatch[1], tsMatch[2]) - offsetSec));
      rest = rest.slice(tsMatch[0].length);
    }

    if (timestamps.length === 0) continue;

    const { cleanText, words } = parseEnhancedWords(rest, offsetSec);
    for (const time of timestamps) {
      if (!cleanText) {
        entries.push({ time, text: '', isBreak: true });
      } else {
        const entry: LyricLine = { time, text: cleanText };
        if (words) entry.words = words;
        entries.push(entry);
      }
    }
  }

  // Sort chronologically so repeated choruses and out-of-order LRC blocks line up cleanly
  entries.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));

  // Trim leading/trailing break markers & collapse consecutive breaks
  const cleaned: LyricLine[] = [];
  for (const entry of entries) {
    if (entry.isBreak) {
      if (cleaned.length === 0) continue;
      if (cleaned[cleaned.length - 1].isBreak) continue;
    }
    cleaned.push(entry);
  }
  while (cleaned.length > 0 && cleaned[cleaned.length - 1].isBreak) {
    cleaned.pop();
  }

  return cleaned;
}

function formatLrclibPayload(
  data: LrclibRecord,
  requestedDuration?: number
): {
  type: 'synced' | 'plain';
  source: 'lrclib';
  lines: LyricLine[];
  matchedDuration?: number;
  durationDiff?: number;
} | null {
  const matchedDuration =
    typeof data?.duration === 'number' && Number.isFinite(data.duration) && data.duration > 0
      ? data.duration
      : undefined;
  const durationDiff =
    matchedDuration !== undefined && requestedDuration && requestedDuration > 0
      ? Math.round((requestedDuration - matchedDuration) * 10) / 10
      : undefined;

  if (typeof data?.syncedLyrics === 'string' && data.syncedLyrics.trim()) {
    const lines = parseLrc(data.syncedLyrics);
    if (lines.length > 0) {
      return {
        type: 'synced',
        source: 'lrclib',
        lines,
        matchedDuration,
        durationDiff,
      };
    }
  }

  if (typeof data?.plainLyrics === 'string' && data.plainLyrics.trim()) {
    const lines = data.plainLyrics
      .replace(/\r/g, '')
      .split('\n')
      .map((line) => ({ text: line.trim() }))
      .filter((line) => line.text.length > 0);
    if (lines.length > 0) {
      return {
        type: 'plain',
        source: 'lrclib',
        lines,
        matchedDuration,
        durationDiff,
      };
    }
  }

  return null;
}

function scoreCandidate(
  candidate: LrclibRecord,
  targetTitleKey: string,
  targetArtistKey: string,
  targetDuration?: number
): number {
  let score = 0;
  const hasSynced = Boolean(candidate?.syncedLyrics && candidate.syncedLyrics.trim());
  const hasPlain = Boolean(candidate?.plainLyrics && candidate.plainLyrics.trim());

  if (!hasSynced && !hasPlain) return -1000;
  if (candidate.instrumental) return -500;

  if (hasSynced) score += 100;

  const candTitleKey = normalizeTextKey(cleanTrackTitle(candidate.trackName || ''));
  const candArtistKey = normalizeTextKey(candidate.artistName || '');

  if (candTitleKey && targetTitleKey) {
    if (candTitleKey === targetTitleKey) score += 45;
    else if (candTitleKey.includes(targetTitleKey) || targetTitleKey.includes(candTitleKey)) {
      score += 20;
    } else {
      score -= 35;
    }
  }

  if (candArtistKey && targetArtistKey) {
    if (candArtistKey === targetArtistKey) score += 35;
    else if (candArtistKey.includes(targetArtistKey) || targetArtistKey.includes(candArtistKey)) {
      score += 18;
    } else {
      score -= 25;
    }
  }

  if (targetDuration && targetDuration > 0 && typeof candidate.duration === 'number' && candidate.duration > 0) {
    const diff = Math.abs(targetDuration - candidate.duration);
    if (diff <= 1.5) score += 60;
    else if (diff <= 3) score += 45;
    else if (diff <= 6) score += 20;
    else if (diff <= 12) score += 0;
    else if (diff <= 25) score -= 25;
    else score -= 60;
  }

  return score;
}

const LRCLIB_BASE = 'https://lrclib.net';
const USER_AGENT = 'MusicAppByRaizel/1.0 (https://github.com/raizel)';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const videoId = searchParams.get('id');
  const title = searchParams.get('title');
  const artist = searchParams.get('artist');
  const rawDuration = searchParams.get('duration');
  const parsedDuration = rawDuration ? parseFloat(rawDuration) : undefined;
  const duration =
    parsedDuration && Number.isFinite(parsedDuration) && parsedDuration > 0
      ? Math.round(parsedDuration)
      : undefined;

  if (!title || !artist) {
    return NextResponse.json({ error: 'Missing params' }, { status: 400 });
  }

  const cleanedTitle = cleanTrackTitle(title);
  const primaryArtist = artist.split(',')[0]?.trim() || artist.trim();
  const targetTitleKey = normalizeTextKey(cleanedTitle);
  const targetArtistKey = normalizeTextKey(primaryArtist);
  const headers = { 'User-Agent': USER_AGENT };
  const cacheHeaders = {
    'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
  };

  try {
    try {
      // 1. Exact lookup on official LRCLIB API (with duration when available for exact recording match!)
      const exactParams = new URLSearchParams({
        artist_name: primaryArtist,
        track_name: cleanedTitle,
      });
      if (duration) exactParams.set('duration', String(duration));

      const exactRes = await fetch(`${LRCLIB_BASE}/api/get?${exactParams.toString()}`, {
        headers,
      });

      if (exactRes.ok) {
        const exactData = (await exactRes.json()) as LrclibRecord;
        if (exactData?.syncedLyrics) {
          const formatted = formatLrclibPayload(exactData, duration);
          if (formatted) {
            return NextResponse.json({ lyrics: formatted }, { headers: cacheHeaders });
          }
        }
      }

      // 2. Ranked search across LRCLIB candidates (preferring synced + exact duration + artist/title)
      const searchParamsObj = new URLSearchParams({
        track_name: cleanedTitle,
        artist_name: primaryArtist,
      });
      let candidates: LrclibRecord[] = [];
      const searchRes = await fetch(`${LRCLIB_BASE}/api/search?${searchParamsObj.toString()}`, {
        headers,
      });
      if (searchRes.ok) {
        const json = await searchRes.json();
        if (Array.isArray(json)) candidates = json;
      }

      // 3. Broader query fallback if strict artist+title returned nothing
      if (candidates.length === 0) {
        const broadRes = await fetch(
          `${LRCLIB_BASE}/api/search?q=${encodeURIComponent(`${primaryArtist} ${cleanedTitle}`)}`,
          { headers }
        );
        if (broadRes.ok) {
          const json = await broadRes.json();
          if (Array.isArray(json)) candidates = json;
        }
      }

      if (candidates.length > 0) {
        const ranked = candidates
          .map((cand) => ({
            cand,
            score: scoreCandidate(cand, targetTitleKey, targetArtistKey, duration),
          }))
          .filter((item) => item.score > 10)
          .sort((a, b) => b.score - a.score);

        for (const item of ranked) {
          const formatted = formatLrclibPayload(item.cand, duration);
          if (formatted) {
            return NextResponse.json({ lyrics: formatted }, { headers: cacheHeaders });
          }
        }
      }
    } catch (lrcErr) {
      console.warn('LRCLIB unavailable, trying YouTube Music lyrics fallback:', lrcErr);
    }

    // 4. Fallback: YouTube Music native lyrics (plain text)
    if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      try {
        const ytmusic = await getYTMusic();
        const ytLyrics = await ytmusic.getLyrics(videoId);
        if (Array.isArray(ytLyrics) && ytLyrics.length > 0) {
          const lines = ytLyrics
            .map((text) => ({ text: String(text).trim() }))
            .filter((line) => line.text.length > 0);
          if (lines.length > 0) {
            return NextResponse.json(
              {
                lyrics: {
                  type: 'plain',
                  source: 'ytmusic',
                  lines,
                },
              },
              { headers: cacheHeaders }
            );
          }
        }
      } catch (ytErr) {
        console.warn('YTMusic lyrics fallback failed:', ytErr);
      }
    }

    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (err) {
    console.error('Lyrics error:', err);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
