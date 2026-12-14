'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { usePlayerStore } from '@/lib/store';
import { db } from '@/lib/db';
import YouTube from 'react-youtube';
import { motion, AnimatePresence, MotionConfig, useDragControls } from 'motion/react';
import {
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Heart,
  ChevronDown,
  ListMusic,
  Mic2,
  Shuffle,
  Repeat,
  Repeat1,
  MoreVertical,
  Cast,
  ListPlus,
  User,
  RefreshCw,
  X,
  Sparkles,
  Loader2,
  Music2,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { cn, getHighResImage } from '@/lib/utils';
import { getArtistNames, getPrimaryArtistId } from '@/lib/trackUtils';
import Image from 'next/image';
import { useRouter } from 'next/navigation';

import { MarqueeText } from './MarqueeText';

type ExpandedPanel = 'cover' | 'lyrics' | 'upnext';

interface RaizelNativeBridgeAPI {
  isNativeApp?: () => boolean;
  getAppVersion?: () => string;
  updatePlayback?: (
    title: string,
    artist: string,
    artworkUrl: string,
    isPlaying: boolean,
    durationSec: number,
    positionSec: number
  ) => void;
  stopPlayback?: () => void;
}

declare global {
  interface Window {
    RaizelNative?: RaizelNativeBridgeAPI;
    __raizelNativeAction?: (action: string) => void;
  }
}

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

function findActiveLyricIndex(lines: LyricLine[], effectiveTime: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = lines[mid].time;
    if (t !== undefined && t <= effectiveTime) {
      best = mid;
      lo = mid + 1;
    } else if (t === undefined) {
      hi = mid - 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function findActiveWordIndex(words: LyricWord[] | undefined, effectiveTime: number): number {
  if (!words || words.length === 0) return -1;
  let best = -1;
  for (let i = 0; i < words.length; i++) {
    if (words[i].time <= effectiveTime) best = i;
    else break;
  }
  return best;
}

const MAX_CONSECUTIVE_ERRORS = 5;

function safeSetActionHandler(
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null
) {
  try {
    navigator.mediaSession.setActionHandler(action, handler);
  } catch {
    // Browser doesn't support this MediaSession action
  }
}

export function Player() {
  const router = useRouter();
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const queue = usePlayerStore((state) => state.queue);
  const queueIndex = usePlayerStore((state) => state.queueIndex);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const isExpanded = usePlayerStore((state) => state.isExpanded);
  const progress = usePlayerStore((state) => state.progress);
  const duration = usePlayerStore((state) => state.duration);
  const playContext = usePlayerStore((state) => state.playContext);
  const isShuffle = usePlayerStore((state) => state.isShuffle);
  const repeatMode = usePlayerStore((state) => state.repeatMode);
  const autoplaySimilar = usePlayerStore((state) => state.autoplaySimilar);
  const radioSeed = usePlayerStore((state) => state.radioSeed);
  const isFetchingUpNext = usePlayerStore((state) => state.isFetchingUpNext);
  const upNextError = usePlayerStore((state) => state.upNextError);
  const seekRequest = usePlayerStore((state) => state.seekRequest);
  const lyricOffsets = usePlayerStore((state) => state.lyricOffsets);
  const dominantColor = usePlayerStore((state) => state.dominantColor);

  const setPlaying = usePlayerStore((state) => state.setPlaying);
  const setExpanded = usePlayerStore((state) => state.setExpanded);
  const setProgress = usePlayerStore((state) => state.setProgress);
  const setDuration = usePlayerStore((state) => state.setDuration);
  const setLyricOffset = usePlayerStore((state) => state.setLyricOffset);
  const playNext = usePlayerStore((state) => state.playNext);
  const playPrev = usePlayerStore((state) => state.playPrev);
  const playAtIndex = usePlayerStore((state) => state.playAtIndex);
  const removeFromQueue = usePlayerStore((state) => state.removeFromQueue);
  const clearUpcomingQueue = usePlayerStore((state) => state.clearUpcomingQueue);
  const prefetchUpNext = usePlayerStore((state) => state.prefetchUpNext);
  const setTrackToAdd = usePlayerStore((state) => state.setTrackToAdd);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const toggleRepeat = usePlayerStore((state) => state.toggleRepeat);
  const toggleAutoplaySimilar = usePlayerStore((state) => state.toggleAutoplaySimilar);

  const [mounted, setMounted] = useState(false);
  const [isLiked, setIsLiked] = useState(false);
  const [likePulseKey, setLikePulseKey] = useState(0);
  const [lyrics, setLyrics] = useState<LyricLine[] | null>(null);
  const [lyricsType, setLyricsType] = useState<'synced' | 'plain' | null>(null);
  const [lyricsSource, setLyricsSource] = useState<'lrclib' | 'ytmusic' | null>(null);
  const [lyricsDurationDiff, setLyricsDurationDiff] = useState<number | null>(null);
  const [activeLyricIndex, setActiveLyricIndex] = useState(-1);
  const [activeWordIndex, setActiveWordIndex] = useState(-1);
  const [isUserScrollingLyrics, setIsUserScrollingLyrics] = useState(false);
  const [activePanel, setActivePanel] = useState<ExpandedPanel>('cover');
  const [playbackNotice, setPlaybackNotice] = useState<string | null>(null);
  const [initialVideoId, setInitialVideoId] = useState<string | null>(null);

  const playerRef = useRef<any>(null);
  const isPlayerReadyRef = useRef(false);
  const lastLoadedVideoIdRef = useRef<string | null>(null);
  const userPausedRef = useRef(true);
  const isTransitioningRef = useRef(false);
  const transitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const visibilityHiddenAtRef = useRef(0);
  const backgroundResumeAttemptedRef = useRef(false);
  const consecutiveErrorsRef = useRef(0);
  const triedAlternativeForRef = useRef<string | null>(null);
  const lastPositionSyncRef = useRef(0);
  const lastSeekSeqRef = useRef(0);
  const dragControls = useDragControls();
  const lyricsContainerRef = useRef<HTMLDivElement>(null);
  const lyricLineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const autoScrollPausedUntilRef = useRef(0);
  const scrollResumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lyricsFetchedWithDurationRef = useRef<{ videoId: string; duration: number } | null>(null);
  const clockAnchorRef = useRef({
    mediaTime: 0,
    wallTime: 0,
    playing: false,
    buffering: false,
  });

  const getSmoothMediaTime = useCallback(() => {
    const a = clockAnchorRef.current;
    if (!a.playing || a.buffering) return a.mediaTime;
    return Math.max(0, a.mediaTime + (performance.now() - a.wallTime) / 1000);
  }, []);

  const setClockAnchor = useCallback((mediaTime: number, playing: boolean, buffering = false) => {
    clockAnchorRef.current = {
      mediaTime: Math.max(0, Number.isFinite(mediaTime) ? mediaTime : 0),
      wallTime: performance.now(),
      playing,
      buffering,
    };
  }, []);

  const currentLyricOffset = currentTrack?.videoId ? lyricOffsets[currentTrack.videoId] || 0 : 0;

  useEffect(() => {
    setMounted(true);
  }, []);

  // Capture initial videoId once so react-youtube keeps ONE persistent iframe instance
  useEffect(() => {
    if (mounted && currentTrack?.videoId && !initialVideoId) {
      setInitialVideoId(currentTrack.videoId);
    }
  }, [mounted, currentTrack?.videoId, initialVideoId]);

  const clearTransitionFlagLater = useCallback(() => {
    if (transitionTimerRef.current) clearTimeout(transitionTimerRef.current);
    transitionTimerRef.current = setTimeout(() => {
      isTransitioningRef.current = false;
    }, 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current) clearTimeout(transitionTimerRef.current);
      if (scrollResumeTimerRef.current) clearTimeout(scrollResumeTimerRef.current);
    };
  }, []);

  const updateMediaSessionPosition = useCallback((pos?: number, dur?: number) => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (typeof navigator.mediaSession.setPositionState !== 'function') return;

    const state = usePlayerStore.getState();
    const effectiveDuration = dur ?? state.duration;
    const effectivePosition = pos ?? state.progress;

    if (
      !Number.isFinite(effectiveDuration) ||
      effectiveDuration <= 0 ||
      !Number.isFinite(effectivePosition) ||
      effectivePosition < 0
    ) {
      return;
    }

    try {
      navigator.mediaSession.setPositionState({
        duration: effectiveDuration,
        playbackRate: 1,
        position: Math.min(effectivePosition, effectiveDuration),
      });
    } catch {
      // Some browsers throw if metadata isn't ready yet
    }
  }, []);

  const handleTogglePlay = useCallback(() => {
    const state = usePlayerStore.getState();
    if (state.isPlaying) {
      userPausedRef.current = true;
      setClockAnchor(getSmoothMediaTime(), false, false);
      setPlaying(false);
      if (playerRef.current && isPlayerReadyRef.current) {
        try {
          playerRef.current.pauseVideo();
        } catch {
          // ignore
        }
      }
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    } else {
      userPausedRef.current = false;
      setClockAnchor(state.progress, true, false);
      setPlaybackNotice(null);
      setPlaying(true);
      if (playerRef.current && isPlayerReadyRef.current) {
        try {
          playerRef.current.playVideo();
        } catch {
          // ignore
        }
      }
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    }
  }, [setPlaying, setClockAnchor, getSmoothMediaTime]);

  const loadVideoInIframe = useCallback(
    (videoId: string, autoplay: boolean, startSeconds = 0) => {
      if (!playerRef.current || !isPlayerReadyRef.current) return;
      lastLoadedVideoIdRef.current = videoId;
      isTransitioningRef.current = autoplay;
      if (autoplay) {
        userPausedRef.current = false;
        clearTransitionFlagLater();
      }
      try {
        if (autoplay) {
          playerRef.current.loadVideoById({ videoId, startSeconds });
        } else {
          playerRef.current.cueVideoById({ videoId, startSeconds });
        }
      } catch {
        // Fallback to string signature
        if (autoplay) {
          playerRef.current.loadVideoById(videoId, startSeconds);
        } else {
          playerRef.current.cueVideoById(videoId, startSeconds);
        }
      }
    },
    [clearTransitionFlagLater]
  );

  // Sync track changes into the persistent iframe
  useEffect(() => {
    if (!currentTrack?.videoId || !playerRef.current || !isPlayerReadyRef.current) return;
    if (lastLoadedVideoIdRef.current === currentTrack.videoId) return;

    const state = usePlayerStore.getState();
    const startSeconds = !state.isPlaying && state.progress > 2 ? state.progress : 0;
    triedAlternativeForRef.current = null;
    backgroundResumeAttemptedRef.current = false;
    setPlaybackNotice(null);
    setClockAnchor(startSeconds, false, false);
    loadVideoInIframe(currentTrack.videoId, state.isPlaying, startSeconds);
  }, [currentTrack?.videoId, loadVideoInIframe, setClockAnchor]);

  // Apply explicit seek requests from store (e.g., playPrev restarting at 0 or repeat-one)
  useEffect(() => {
    if (!seekRequest || seekRequest.seq === lastSeekSeqRef.current) return;
    lastSeekSeqRef.current = seekRequest.seq;
    const playingNow = usePlayerStore.getState().isPlaying;
    setClockAnchor(seekRequest.time, playingNow, false);
    if (playerRef.current && isPlayerReadyRef.current) {
      try {
        playerRef.current.seekTo(seekRequest.time, true);
        if (playingNow) {
          playerRef.current.playVideo();
        }
      } catch {
        // ignore
      }
      updateMediaSessionPosition(seekRequest.time);
    }
  }, [seekRequest, updateMediaSessionPosition, setClockAnchor]);

  // Sync play/pause state changes coming from outside Player (e.g., clicking a song while paused)
  useEffect(() => {
    if (!playerRef.current || !isPlayerReadyRef.current) return;
    if (isPlaying) {
      userPausedRef.current = false;
      try {
        const playerState = playerRef.current.getPlayerState?.();
        if (playerState !== YouTube.PlayerState.PLAYING && playerState !== YouTube.PlayerState.BUFFERING) {
          playerRef.current.playVideo();
        }
      } catch {
        // ignore
      }
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
    } else {
      userPausedRef.current = true;
      try {
        const playerState = playerRef.current.getPlayerState?.();
        if (playerState === YouTube.PlayerState.PLAYING || playerState === YouTube.PlayerState.BUFFERING) {
          playerRef.current.pauseVideo();
        }
      } catch {
        // ignore
      }
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
    }
  }, [isPlaying]);

  // Sync volume from store
  const volume = usePlayerStore((state) => state.volume);
  useEffect(() => {
    if (playerRef.current && isPlayerReadyRef.current && typeof playerRef.current.setVolume === 'function') {
      try {
        playerRef.current.setVolume(volume);
      } catch {
        // ignore
      }
    }
  }, [volume]);

  // Reset lyrics when track changes
  useEffect(() => {
    setLyrics(null);
    setLyricsType(null);
    setLyricsSource(null);
    setLyricsDurationDiff(null);
    setActiveLyricIndex(-1);
    setActiveWordIndex(-1);
    setIsUserScrollingLyrics(false);
    autoScrollPausedUntilRef.current = 0;
    lyricLineRefs.current = [];
    lyricsFetchedWithDurationRef.current = null;
  }, [currentTrack?.videoId]);

  // Check liked state
  useEffect(() => {
    if (currentTrack?.videoId) {
      db.isLiked(currentTrack.videoId).then(setIsLiked).catch(() => setIsLiked(false));
    }
  }, [currentTrack?.videoId]);

  // Fetch duration-matched lyrics when lyrics panel is open
  // (re-fetches once if initial duration was unknown and real duration later arrives)
  useEffect(() => {
    if (!currentTrack || activePanel !== 'lyrics') return;

    const prevFetch = lyricsFetchedWithDurationRef.current;
    const roundedDur = duration > 0 ? Math.round(duration) : 0;
    const alreadyFetchedExact =
      prevFetch &&
      prevFetch.videoId === currentTrack.videoId &&
      (prevFetch.duration > 0 || roundedDur === 0 || Math.abs(prevFetch.duration - roundedDur) <= 4);

    if (lyrics && alreadyFetchedExact) return;

    let cancelled = false;
    const waitMs = roundedDur === 0 ? 750 : 0;

    const timer = setTimeout(() => {
      if (cancelled) return;
      const latestDur = Math.round(usePlayerStore.getState().duration || 0);
      lyricsFetchedWithDurationRef.current = { videoId: currentTrack.videoId, duration: latestDur };

      const artistName = getArtistNames(currentTrack);
      const queryParams = new URLSearchParams({
        id: currentTrack.videoId,
        title: currentTrack.name,
        artist: artistName,
      });
      if (latestDur > 0) queryParams.set('duration', String(latestDur));

      fetch(`/api/lyrics?${queryParams.toString()}`)
        .then((res) => res.json())
        .then((data) => {
          if (cancelled) return;
          if (data?.lyrics?.lines?.length) {
            setLyricsType(data.lyrics.type);
            setLyricsSource(data.lyrics.source || null);
            setLyricsDurationDiff(
              typeof data.lyrics.durationDiff === 'number' ? data.lyrics.durationDiff : null
            );
            setLyrics(data.lyrics.lines);
          } else {
            setLyrics([{ text: 'Lirik belum tersedia untuk lagu ini.' }]);
            setLyricsType('plain');
            setLyricsSource(null);
            setLyricsDurationDiff(null);
          }
        })
        .catch(() => {
          if (cancelled) return;
          setLyrics([{ text: 'Lirik belum tersedia untuk lagu ini.' }]);
          setLyricsType('plain');
          setLyricsSource(null);
          setLyricsDurationDiff(null);
        });
    }, waitMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [currentTrack, activePanel, duration, lyrics]);

  // 60fps interpolated lyric sync loop (only runs while Lyrics panel is visible & synced)
  useEffect(() => {
    if (!isExpanded || activePanel !== 'lyrics' || lyricsType !== 'synced' || !lyrics?.length) {
      return;
    }

    let rafId = 0;
    let lastLineIdx = -999;
    let lastWordIdx = -999;

    const tick = () => {
      const effectiveTime = getSmoothMediaTime() + currentLyricOffset;
      const idx = findActiveLyricIndex(lyrics, effectiveTime);
      const wordIdx = idx >= 0 ? findActiveWordIndex(lyrics[idx].words, effectiveTime) : -1;

      if (idx !== lastLineIdx) {
        lastLineIdx = idx;
        setActiveLyricIndex(idx);
      }
      if (wordIdx !== lastWordIdx) {
        lastWordIdx = wordIdx;
        setActiveWordIndex(wordIdx);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isExpanded, activePanel, lyricsType, lyrics, currentLyricOffset, getSmoothMediaTime]);

  // Keep active lyric centered unless user manually scrolled recently
  useEffect(() => {
    if (!isExpanded || activePanel !== 'lyrics' || lyricsType !== 'synced') return;
    if (activeLyricIndex < 0) return;
    if (Date.now() < autoScrollPausedUntilRef.current) return;

    const targetEl = lyricLineRefs.current[activeLyricIndex];
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeLyricIndex, isExpanded, activePanel, lyricsType]);

  const handleLyricsUserScroll = useCallback(() => {
    autoScrollPausedUntilRef.current = Date.now() + 4500;
    setIsUserScrollingLyrics(true);
    if (scrollResumeTimerRef.current) clearTimeout(scrollResumeTimerRef.current);
    scrollResumeTimerRef.current = setTimeout(() => {
      setIsUserScrollingLyrics(false);
    }, 4500);
  }, []);

  const handleJumpToActiveLyric = useCallback(() => {
    autoScrollPausedUntilRef.current = 0;
    setIsUserScrollingLyrics(false);
    if (scrollResumeTimerRef.current) clearTimeout(scrollResumeTimerRef.current);
    const targetEl = activeLyricIndex >= 0 ? lyricLineRefs.current[activeLyricIndex] : null;
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeLyricIndex]);

  const handleLike = useCallback(
    async (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (!currentTrack) return;
      if (isLiked) {
        await db.removeLikedSong(currentTrack.videoId);
        setIsLiked(false);
      } else {
        await db.addLikedSong(currentTrack);
        setIsLiked(true);
        setLikePulseKey((k) => k + 1);
      }
    },
    [currentTrack, isLiked]
  );

  const onReady = useCallback(
    async (event: any) => {
      playerRef.current = event.target;
      isPlayerReadyRef.current = true;

      // Ensure iframe permits background media & autoplay policies
      try {
        const iframe: HTMLIFrameElement | null = event.target.getIframe?.() ?? null;
        if (iframe) {
          iframe.setAttribute(
            'allow',
            'autoplay; encrypted-media; picture-in-picture; fullscreen'
          );
          iframe.setAttribute('playsinline', '1');
        }
      } catch {
        // ignore
      }

      const state = usePlayerStore.getState();
      try {
        event.target.setVolume?.(state.volume);
      } catch {
        // ignore
      }

      if (state.currentTrack) {
        lastLoadedVideoIdRef.current = state.currentTrack.videoId;
        if (state.isPlaying) {
          userPausedRef.current = false;
          try {
            event.target.playVideo();
          } catch {
            // ignore
          }
        } else if (state.progress > 2) {
          try {
            event.target.seekTo(state.progress, true);
            event.target.pauseVideo();
          } catch {
            // ignore
          }
        }
      }

      try {
        const dur = await event.target.getDuration();
        if (dur && dur > 0) {
          setDuration(dur);
          updateMediaSessionPosition(state.progress, dur);
        }
      } catch {
        // ignore
      }
    },
    [setDuration, updateMediaSessionPosition]
  );

  const onStateChange = useCallback(
    async (event: any) => {
      const stateCode = event.data;

      if (stateCode === YouTube.PlayerState.BUFFERING) {
        try {
          const cur = await event.target.getCurrentTime?.();
          setClockAnchor(
            typeof cur === 'number' && Number.isFinite(cur) ? cur : getSmoothMediaTime(),
            true,
            true
          );
        } catch {
          setClockAnchor(getSmoothMediaTime(), true, true);
        }
        return;
      }

      if (stateCode === YouTube.PlayerState.PLAYING) {
        consecutiveErrorsRef.current = 0;
        isTransitioningRef.current = false;
        backgroundResumeAttemptedRef.current = false;
        userPausedRef.current = false;
        setPlaybackNotice(null);
        setPlaying(true);

        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'playing';
        }

        try {
          const [dur, cur] = await Promise.all([
            event.target.getDuration?.(),
            event.target.getCurrentTime?.(),
          ]);
          if (dur && dur > 0) setDuration(dur);
          if (typeof cur === 'number' && Number.isFinite(cur)) {
            setClockAnchor(cur, true, false);
            setProgress(cur);
            updateMediaSessionPosition(cur, dur || usePlayerStore.getState().duration);
          } else {
            setClockAnchor(usePlayerStore.getState().progress, true, false);
          }
        } catch {
          setClockAnchor(usePlayerStore.getState().progress, true, false);
        }
        return;
      }

      if (stateCode === YouTube.PlayerState.PAUSED) {
        // Ignore transient pause emitted while swapping videoId
        if (isTransitioningRef.current) return;

        // If user explicitly paused via UI or lock-screen controls, respect it immediately
        if (userPausedRef.current) {
          setClockAnchor(getSmoothMediaTime(), false, false);
          setPlaying(false);
          if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
          return;
        }

        // Only try ONE gentle auto-resume if mobile OS paused right when screen locked/switched away
        const recentlyHidden =
          document.visibilityState === 'hidden' &&
          visibilityHiddenAtRef.current > 0 &&
          Date.now() - visibilityHiddenAtRef.current < 1500;

        if (
          recentlyHidden &&
          !backgroundResumeAttemptedRef.current &&
          usePlayerStore.getState().isPlaying
        ) {
          backgroundResumeAttemptedRef.current = true;
          try {
            event.target.playVideo();
            return;
          } catch {
            // Fall through to pause sync
          }
        }

        // Otherwise OS/headset/user paused it — sync state cleanly (never fight lock-screen Pause!)
        userPausedRef.current = true;
        setClockAnchor(getSmoothMediaTime(), false, false);
        setPlaying(false);
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
        return;
      }

      if (stateCode === YouTube.PlayerState.ENDED) {
        setClockAnchor(0, false, false);
        const store = usePlayerStore.getState();

        // Repeat One: synchronous restart keeps audio focus alive on mobile
        if (store.repeatMode === 'one' && store.currentTrack) {
          setClockAnchor(0, true, false);
          try {
            event.target.seekTo(0, true);
            event.target.playVideo();
          } catch {
            // ignore
          }
          setProgress(0);
          updateMediaSessionPosition(0, store.duration);
          return;
        }

        // FAST PATH: Pre-fetched next track is already in queue — switch SYNCHRONOUSLY inside ENDED
        // so mobile browsers never drop the audio session waiting on network fetch!
        const hasUpcoming = store.queueIndex < store.queue.length - 1;
        if (hasUpcoming) {
          const nextTrack = store.queue[store.queueIndex + 1];
          if (nextTrack?.videoId) {
            lastLoadedVideoIdRef.current = nextTrack.videoId;
            isTransitioningRef.current = true;
            userPausedRef.current = false;
            clearTransitionFlagLater();
            try {
              event.target.loadVideoById({ videoId: nextTrack.videoId, startSeconds: 0 });
            } catch {
              try {
                event.target.loadVideoById(nextTrack.videoId, 0);
              } catch {
                // ignore
              }
            }
          }
        }

        void store.playNext({ fromEnded: true });
      }
    },
    [setPlaying, setDuration, setProgress, updateMediaSessionPosition, clearTransitionFlagLater, setClockAnchor, getSmoothMediaTime]
  );

  const onError = useCallback(
    async (event: any) => {
      const error = event.data;
      const store = usePlayerStore.getState();
      const track = store.currentTrack;
      console.error('YouTube Player Error:', error, track?.videoId);

      // Error 101 or 150: embed disabled. 100: not found.
      if (
        (error === 101 || error === 150 || error === 100) &&
        track &&
        triedAlternativeForRef.current !== track.videoId
      ) {
        triedAlternativeForRef.current = track.videoId;
        try {
          const artistName = getArtistNames(track);
          const query = `${track.name} ${artistName} official audio`;
          const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
          if (res.ok) {
            const items = await res.json();
            const alternative = Array.isArray(items)
              ? items.find(
                  (v: any) =>
                    typeof v?.videoId === 'string' &&
                    /^[a-zA-Z0-9_-]{11}$/.test(v.videoId) &&
                    v.videoId !== track.videoId &&
                    (v.type === 'SONG' || v.type === 'VIDEO')
                )
              : null;
            if (alternative?.videoId) {
              loadVideoInIframe(alternative.videoId, true, 0);
              return;
            }
          }
        } catch (err) {
          console.error('Failed to find alternative video', err);
        }
      }

      consecutiveErrorsRef.current += 1;
      if (consecutiveErrorsRef.current >= MAX_CONSECUTIVE_ERRORS) {
        userPausedRef.current = true;
        setPlaying(false);
        setPlaybackNotice('Beberapa lagu gagal diputar. Cek koneksi internet lalu tekan Play.');
        return;
      }

      setPlaybackNotice('Lagu dibatasi, otomatis pindah ke lagu berikutnya...');
      await store.playNext();
    },
    [loadVideoInIframe, setPlaying]
  );

  // Smart progress polling + drift correction for the 60fps interpolated clock
  useEffect(() => {
    if (!isPlaying) return;

    const interval = setInterval(async () => {
      if (document.visibilityState === 'hidden') return;
      if (!playerRef.current || !isPlayerReadyRef.current) return;
      try {
        const time = await playerRef.current.getCurrentTime?.();
        if (typeof time === 'number' && Number.isFinite(time)) {
          const anchor = clockAnchorRef.current;
          const predicted = getSmoothMediaTime();
          // Ignore tiny < 80ms postMessage jitter; snap immediately on real drift or after buffering
          if (!anchor.playing || anchor.buffering || Math.abs(time - predicted) >= 0.08) {
            const playerState = playerRef.current.getPlayerState?.();
            const isBuf = playerState === YouTube.PlayerState.BUFFERING;
            setClockAnchor(time, true, isBuf);
          }
          setProgress(time);
          const now = Date.now();
          if (now - lastPositionSyncRef.current >= 2000) {
            lastPositionSyncRef.current = now;
            updateMediaSessionPosition(time);
          }
        }
      } catch {
        // ignore
      }
    }, 300);

    return () => clearInterval(interval);
  }, [isPlaying, setProgress, updateMediaSessionPosition, getSmoothMediaTime, setClockAnchor]);

  // Complete Media Session API (lock-screen + Bluetooth + notification controls)
  useEffect(() => {
    if (!currentTrack || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

    const artistName = getArtistNames(currentTrack);
    const rawThumb = currentTrack.thumbnails?.[currentTrack.thumbnails.length - 1]?.url;

    const artworkSizes = [96, 128, 192, 256, 384, 512];
    const artwork = artworkSizes.map((size) => ({
      src: getHighResImage(rawThumb, size),
      sizes: `${size}x${size}`,
    }));

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.name,
        artist: artistName,
        album: radioSeed && playContext === 'similar' ? `Radio • ${radioSeed.name}` : 'Music App By Raizel',
        artwork,
      });
    } catch {
      // ignore older browsers
    }

    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';

    safeSetActionHandler('play', () => {
      userPausedRef.current = false;
      setPlaybackNotice(null);
      setPlaying(true);
      try {
        playerRef.current?.playVideo();
      } catch {
        // ignore
      }
      navigator.mediaSession.playbackState = 'playing';
      updateMediaSessionPosition();
    });

    safeSetActionHandler('pause', () => {
      userPausedRef.current = true;
      setPlaying(false);
      try {
        playerRef.current?.pauseVideo();
      } catch {
        // ignore
      }
      navigator.mediaSession.playbackState = 'paused';
      updateMediaSessionPosition();
    });

    safeSetActionHandler('stop', () => {
      userPausedRef.current = true;
      setPlaying(false);
      try {
        playerRef.current?.pauseVideo();
      } catch {
        // ignore
      }
      navigator.mediaSession.playbackState = 'none';
    });

    safeSetActionHandler('previoustrack', () => {
      userPausedRef.current = false;
      playPrev();
    });

    safeSetActionHandler('nexttrack', () => {
      userPausedRef.current = false;
      void playNext();
    });

    safeSetActionHandler('seekto', (details) => {
      if (typeof details.seekTime !== 'number' || !Number.isFinite(details.seekTime)) return;
      const clamped = Math.max(0, Math.min(details.seekTime, usePlayerStore.getState().duration || details.seekTime));
      setClockAnchor(clamped, usePlayerStore.getState().isPlaying, false);
      setProgress(clamped);
      try {
        playerRef.current?.seekTo(clamped, true);
      } catch {
        // ignore
      }
      updateMediaSessionPosition(clamped);
    });

    safeSetActionHandler('seekbackward', (details) => {
      const offset = details.seekOffset || 10;
      const target = Math.max(0, usePlayerStore.getState().progress - offset);
      setClockAnchor(target, usePlayerStore.getState().isPlaying, false);
      setProgress(target);
      try {
        playerRef.current?.seekTo(target, true);
      } catch {
        // ignore
      }
      updateMediaSessionPosition(target);
    });

    safeSetActionHandler('seekforward', (details) => {
      const offset = details.seekOffset || 10;
      const state = usePlayerStore.getState();
      const target = state.duration > 0
        ? Math.min(state.duration, state.progress + offset)
        : state.progress + offset;
      setClockAnchor(target, state.isPlaying, false);
      setProgress(target);
      try {
        playerRef.current?.seekTo(target, true);
      } catch {
        // ignore
      }
      updateMediaSessionPosition(target);
    });

    updateMediaSessionPosition();
  }, [currentTrack, playContext, radioSeed, isPlaying, setPlaying, setProgress, playNext, playPrev, updateMediaSessionPosition, setClockAnchor]);

  // Native Android APK bridge (Foreground MediaService + WakeLock + Notification controls)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.RaizelNative?.isNativeApp?.()) return;

    window.__raizelNativeAction = (action: string) => {
      if (action === 'play') {
        userPausedRef.current = false;
        setPlaybackNotice(null);
        setPlaying(true);
        try {
          playerRef.current?.playVideo();
        } catch {
          // ignore
        }
      } else if (action === 'pause') {
        userPausedRef.current = true;
        setClockAnchor(getSmoothMediaTime(), false, false);
        setPlaying(false);
        try {
          playerRef.current?.pauseVideo();
        } catch {
          // ignore
        }
      } else if (action === 'next') {
        userPausedRef.current = false;
        void playNext();
      } else if (action === 'prev') {
        userPausedRef.current = false;
        playPrev();
      } else if (action === 'stop') {
        userPausedRef.current = true;
        setPlaying(false);
        try {
          playerRef.current?.pauseVideo();
        } catch {
          // ignore
        }
      }
    };

    return () => {
      delete window.__raizelNativeAction;
    };
  }, [setPlaying, playNext, playPrev, setClockAnchor, getSmoothMediaTime]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.RaizelNative?.updatePlayback) return;

    const pushState = () => {
      const state = usePlayerStore.getState();
      if (!state.currentTrack) {
        window.RaizelNative?.stopPlayback?.();
        return;
      }
      const rawThumb = state.currentTrack.thumbnails?.[state.currentTrack.thumbnails.length - 1]?.url;
      window.RaizelNative?.updatePlayback?.(
        state.currentTrack.name,
        getArtistNames(state.currentTrack),
        getHighResImage(rawThumb, 512),
        state.isPlaying,
        state.duration || 0,
        state.progress || 0
      );
    };

    pushState();
    if (!isPlaying) return;

    const syncInterval = setInterval(pushState, 2000);
    return () => clearInterval(syncInterval);
  }, [currentTrack, isPlaying, duration]);

  // Visibility & pagehide lifecycle: persist exact progress + sync UI when returning to tab
  useEffect(() => {
    const syncCurrentTime = async () => {
      if (!playerRef.current || !isPlayerReadyRef.current) return;
      try {
        const [cur, dur] = await Promise.all([
          playerRef.current.getCurrentTime?.(),
          playerRef.current.getDuration?.(),
        ]);
        if (typeof cur === 'number' && Number.isFinite(cur)) {
          const st = usePlayerStore.getState();
          setClockAnchor(cur, st.isPlaying, false);
          setProgress(cur);
        }
        if (typeof dur === 'number' && dur > 0) setDuration(dur);
        updateMediaSessionPosition(cur, dur);
      } catch {
        // ignore
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        visibilityHiddenAtRef.current = Date.now();
        void syncCurrentTime();
        return;
      }

      if (document.visibilityState === 'visible') {
        void syncCurrentTime();
        const state = usePlayerStore.getState();
        if (state.isPlaying && !userPausedRef.current && playerRef.current && isPlayerReadyRef.current) {
          try {
            const ps = playerRef.current.getPlayerState?.();
            if (ps !== YouTube.PlayerState.PLAYING && ps !== YouTube.PlayerState.BUFFERING) {
              playerRef.current.playVideo();
            }
          } catch {
            // ignore
          }
        }
      }
    };

    const handlePageHide = () => {
      if (playerRef.current && isPlayerReadyRef.current) {
        try {
          const cur = playerRef.current.getCurrentTime?.();
          if (typeof cur === 'number' && Number.isFinite(cur)) {
            setProgress(cur);
          }
        } catch {
          // ignore
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [setProgress, setDuration, updateMediaSessionPosition, setClockAnchor]);

  // Proactively keep upcoming queue stocked whenever it's running low
  useEffect(() => {
    if (!currentTrack) return;
    if (playContext !== 'similar' && !autoplaySimilar) return;
    const remaining = queue.length - 1 - queueIndex;
    if (remaining <= 3 && !isFetchingUpNext && !upNextError) {
      void prefetchUpNext(false);
    }
  }, [currentTrack?.videoId, queue.length, queueIndex, playContext, autoplaySimilar, isFetchingUpNext, upNextError, prefetchUpNext]);

  const formatTime = (seconds?: number) => {
    if (!seconds || isNaN(seconds)) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = Number(e.target.value);
    setClockAnchor(newTime, usePlayerStore.getState().isPlaying, false);
    setProgress(newTime);
    if (playerRef.current && isPlayerReadyRef.current) {
      try {
        playerRef.current.seekTo(newTime, true);
      } catch {
        // ignore
      }
    }
    updateMediaSessionPosition(newTime);
  };

  const handleRefreshRadio = () => {
    clearUpcomingQueue();
    void prefetchUpNext(true);
  };

  if (!mounted || !currentTrack) return null;

  const thumbnail = getHighResImage(
    currentTrack.thumbnails?.[currentTrack.thumbnails.length - 1]?.url,
    800
  );
  const artistName = getArtistNames(currentTrack);
  const artistId = getPrimaryArtistId(currentTrack);
  const upcomingTracks = queueIndex >= 0 ? queue.slice(queueIndex + 1) : [];
  const progressPercent = duration > 0 ? Math.min(100, Math.max(0, (progress / duration) * 100)) : 0;

  return (
    <MotionConfig reducedMotion="user">
      {/* Persistent YouTube Player (kept inside viewport at minimal opacity so mobile browsers don't throttle it as occluded 1x1) */}
      <div
        aria-hidden="true"
        className="fixed bottom-0 right-0 w-[200px] h-[112px] opacity-[0.005] pointer-events-none -z-50 overflow-hidden"
      >
        {initialVideoId && (
          <YouTube
            videoId={initialVideoId}
            opts={{
              height: '112',
              width: '200',
              playerVars: {
                autoplay: 0,
                controls: 0,
                playsinline: 1,
                enablejsapi: 1,
                rel: 0,
                modestbranding: 1,
                origin:
                  typeof window !== 'undefined'
                    ? window.location.origin
                    : 'https://www.youtube.com',
              },
            }}
            onReady={onReady}
            onStateChange={onStateChange}
            onError={onError}
          />
        )}
      </div>

      {/* Mini Player */}
      <AnimatePresence>
        {!isExpanded && (
          <motion.div
            initial={{ y: 100, opacity: 0, scale: 0.96 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 100, opacity: 0, scale: 0.96 }}
            whileTap={{ scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 360, damping: 30 }}
            className="fixed bottom-[80px] left-4 right-4 z-50 bg-[#1C1C1E]/95 backdrop-blur-md rounded-full flex items-center p-2 pr-3 cursor-pointer shadow-2xl border border-white/10"
            onClick={() => setExpanded(true)}
          >
            <AnimatePresence mode="wait">
              <motion.div
                key={currentTrack.videoId}
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -18 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="flex items-center flex-1 min-w-0"
              >
                {/* Circular Vinyl Album Art with Progress Ring */}
                <div className="relative w-12 h-12 shrink-0 mr-3">
                  <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 100 100">
                    <circle
                      cx="50"
                      cy="50"
                      r="46"
                      fill="none"
                      stroke="rgba(255,255,255,0.1)"
                      strokeWidth="4"
                    />
                    <circle
                      cx="50"
                      cy="50"
                      r="46"
                      fill="none"
                      stroke="#A78BFA"
                      strokeWidth="4"
                      strokeDasharray={`${2 * Math.PI * 46}`}
                      strokeDashoffset={`${2 * Math.PI * 46 * (1 - (duration > 0 ? progress / duration : 0))}`}
                      strokeLinecap="round"
                      className="transition-all duration-300 ease-linear"
                    />
                  </svg>
                  <div
                    className="absolute inset-1 rounded-full overflow-hidden animate-vinyl"
                    style={{ animationPlayState: isPlaying ? 'running' : 'paused' }}
                  >
                    <Image
                      src={thumbnail}
                      alt={currentTrack.name}
                      fill
                      sizes="48px"
                      className="object-cover"
                    />
                  </div>
                </div>

                <div className="flex-1 min-w-0 flex flex-col justify-center">
                  <MarqueeText text={currentTrack.name} className="text-white text-sm font-semibold" />
                  <MarqueeText
                    text={
                      <>
                        {currentTrack.isExplicit && (
                          <span className="bg-white/20 text-[8px] px-1 rounded-sm text-white mr-1">
                            E
                          </span>
                        )}
                        {artistName}
                      </>
                    }
                    className="text-white/60 text-xs"
                  />
                </div>
              </motion.div>
            </AnimatePresence>

            <div className="flex items-center gap-1.5 shrink-0 ml-2">
              <motion.button
                aria-label={isPlaying ? 'Jeda' : 'Putar'}
                whileTap={{ scale: 0.86 }}
                whileHover={{ scale: 1.06 }}
                transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                onClick={(e) => {
                  e.stopPropagation();
                  handleTogglePlay();
                }}
                className="w-9 h-9 rounded-full border border-white/10 flex items-center justify-center text-white hover:bg-white/10 transition-colors"
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={isPlaying ? 'mini-pause' : 'mini-play'}
                    initial={{ opacity: 0, scale: 0.6, rotate: -20 }}
                    animate={{ opacity: 1, scale: 1, rotate: 0 }}
                    exit={{ opacity: 0, scale: 0.6, rotate: 20 }}
                    transition={{ duration: 0.14 }}
                    className="flex items-center justify-center"
                  >
                    {isPlaying ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </motion.span>
                </AnimatePresence>
              </motion.button>
              <motion.button
                aria-label="Lagu berikutnya"
                whileTap={{ scale: 0.86, x: 3 }}
                whileHover={{ scale: 1.06 }}
                transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                onClick={(e) => {
                  e.stopPropagation();
                  userPausedRef.current = false;
                  void playNext();
                }}
                className="w-9 h-9 rounded-full border border-white/10 flex items-center justify-center text-white hover:bg-white/10 transition-colors"
              >
                <SkipForward className="w-4 h-4 fill-current" />
              </motion.button>
              <motion.button
                aria-label={isLiked ? 'Hapus suka' : 'Sukai lagu'}
                whileTap={{ scale: 0.82 }}
                whileHover={{ scale: 1.06 }}
                onClick={handleLike}
                className="relative w-9 h-9 rounded-full border border-white/10 flex items-center justify-center text-white hover:bg-white/10 transition-colors"
              >
                {likePulseKey > 0 && isLiked && (
                  <motion.span
                    key={`mini-ring-${likePulseKey}`}
                    initial={{ scale: 0.6, opacity: 0.7 }}
                    animate={{ scale: 1.65, opacity: 0 }}
                    transition={{ duration: 0.45, ease: 'easeOut' }}
                    className="absolute inset-0 rounded-full border-2 border-[#FA243C] pointer-events-none"
                  />
                )}
                <motion.span
                  key={isLiked ? `mini-liked-${likePulseKey}` : 'mini-unliked'}
                  initial={isLiked && likePulseKey > 0 ? { scale: 0.7 } : false}
                  animate={isLiked && likePulseKey > 0 ? { scale: [1, 1.38, 0.92, 1] } : { scale: 1 }}
                  transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                  className="flex items-center justify-center"
                >
                  <Heart
                    className={`w-4 h-4 transition-colors duration-200 ${isLiked ? 'fill-[#FA243C] text-[#FA243C]' : ''}`}
                  />
                </motion.span>
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Expanded Player */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            drag="y"
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.55 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 110 || info.velocity.y > 600) {
                setExpanded(false);
              }
            }}
            transition={{ type: 'spring', damping: 28, stiffness: 260 }}
            className="fixed inset-0 z-[100] flex flex-col p-6 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:pb-8 will-change-transform"
            style={{
              background: dominantColor
                ? `linear-gradient(to bottom, color-mix(in srgb, ${dominantColor} 42%, #121212) 0%, #121212 100%)`
                : '#121212',
              transition: 'background 700ms ease',
            }}
          >
            {/* Drag-to-dismiss Handle + Header */}
            <div
              onPointerDown={(e) => dragControls.start(e)}
              className="shrink-0 relative z-10 touch-none select-none cursor-grab active:cursor-grabbing"
            >
              <div className="flex justify-center pt-1 pb-2">
                <div className="w-10 h-1 rounded-full bg-white/25" />
              </div>
              <div className="flex justify-between items-center mb-3">
                <motion.button
                  aria-label="Tutup pemutar"
                  whileTap={{ scale: 0.86, y: 2 }}
                  onClick={() => setExpanded(false)}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="p-2 -ml-2 text-white"
                >
                  <ChevronDown className="w-8 h-8" />
                </motion.button>
                <div className="flex flex-col items-center text-center min-w-0 px-2">
                  <span className="text-[10px] uppercase tracking-widest text-white/50">
                    {playContext === 'similar' ? 'Radio Se-Genre' : 'Daftar Putar'}
                  </span>
                  {radioSeed && playContext === 'similar' && (
                    <span className="text-xs text-white/80 font-medium truncate max-w-[180px]">
                      {radioSeed.name}
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <motion.button
                    aria-label="Cast"
                    whileTap={{ scale: 0.88 }}
                    onPointerDown={(e) => e.stopPropagation()}
                    className="p-2 text-white/80 hover:text-white transition-colors"
                  >
                    <Cast className="w-5 h-5" />
                  </motion.button>
                  <motion.button
                    aria-label="Tambahkan ke playlist"
                    whileTap={{ scale: 0.88 }}
                    onClick={() => setTrackToAdd(currentTrack)}
                    onPointerDown={(e) => e.stopPropagation()}
                    className="p-2 -mr-2 text-white/80 hover:text-white transition-colors"
                  >
                    <MoreVertical className="w-5 h-5" />
                  </motion.button>
                </div>
              </div>
            </div>

            <AnimatePresence>
              {playbackNotice && (
                <motion.div
                  initial={{ opacity: 0, y: -10, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.96 }}
                  transition={{ duration: 0.2 }}
                  className="mb-3 px-4 py-2 rounded-xl bg-white/10 backdrop-blur-md border border-white/10 text-xs text-white/90 text-center shrink-0"
                >
                  {playbackNotice}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Content Area */}
            <div className="flex-1 flex flex-col justify-center min-h-0 relative z-10">
              <AnimatePresence mode="wait">
                {activePanel === 'lyrics' ? (
                  <motion.div
                    key="lyrics-scroll"
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ type: 'spring', damping: 20, stiffness: 120 }}
                    className="absolute inset-0 flex flex-col"
                  >
                    {/* Sync Calibration Bar */}
                    {lyricsType === 'synced' && currentTrack && (
                      <div className="shrink-0 mb-2 flex flex-col items-center gap-1.5">
                        <div className="flex items-center gap-1 bg-black/30 backdrop-blur-md border border-white/10 rounded-full px-2 py-1">
                          <span className="text-[10px] text-white/50 px-1.5 font-medium">
                            Sync {currentLyricOffset > 0 ? `+${currentLyricOffset.toFixed(1)}s` : `${currentLyricOffset.toFixed(1)}s`}
                          </span>
                          <button
                            type="button"
                            title="Lambatkan lirik 0.5 detik"
                            onClick={() => setLyricOffset(currentTrack.videoId, currentLyricOffset - 0.5)}
                            className="px-1.5 py-0.5 rounded-full text-[10px] text-white/80 hover:bg-white/15 transition"
                          >
                            -0.5
                          </button>
                          <button
                            type="button"
                            aria-label="Lambatkan lirik 0.1 detik"
                            title="Lambatkan lirik 0.1 detik"
                            onClick={() => setLyricOffset(currentTrack.videoId, currentLyricOffset - 0.1)}
                            className="p-1 rounded-full text-white/80 hover:bg-white/15 transition"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          {currentLyricOffset !== 0 && (
                            <button
                              type="button"
                              aria-label="Reset sinkronisasi lirik"
                              title="Reset ke 0.0s"
                              onClick={() => setLyricOffset(currentTrack.videoId, 0)}
                              className="p-1 rounded-full text-[#C4B5FD] hover:bg-white/15 transition"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label="Cepatkan lirik 0.1 detik"
                            title="Cepatkan lirik 0.1 detik"
                            onClick={() => setLyricOffset(currentTrack.videoId, currentLyricOffset + 0.1)}
                            className="p-1 rounded-full text-white/80 hover:bg-white/15 transition"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            title="Cepatkan lirik 0.5 detik"
                            onClick={() => setLyricOffset(currentTrack.videoId, currentLyricOffset + 0.5)}
                            className="px-1.5 py-0.5 rounded-full text-[10px] text-white/80 hover:bg-white/15 transition"
                          >
                            +0.5
                          </button>
                        </div>
                        {lyricsDurationDiff !== null && Math.abs(lyricsDurationDiff) > 3 && (
                          <p className="text-[10px] text-amber-300/80 text-center">
                            Durasi video beda {lyricsDurationDiff > 0 ? `+${Math.round(lyricsDurationDiff)}` : Math.round(lyricsDurationDiff)}d dari versi lirik — geser −/+ jika kurang pas
                          </p>
                        )}
                      </div>
                    )}

                    {lyricsType === 'plain' && lyricsSource === 'ytmusic' && (
                      <div className="shrink-0 mb-2 flex justify-center">
                        <span className="text-[10px] text-white/50 bg-black/25 border border-white/10 rounded-full px-3 py-1">
                          Lirik teks biasa (versi sinkron belum tersedia untuk lagu ini)
                        </span>
                      </div>
                    )}

                    <div
                      className="relative flex-1 overflow-y-auto no-scrollbar px-2"
                      ref={lyricsContainerRef}
                      onWheel={handleLyricsUserScroll}
                      onTouchStart={handleLyricsUserScroll}
                      style={{
                        maskImage:
                          'linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)',
                        WebkitMaskImage:
                          'linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)',
                      }}
                    >
                      {lyrics ? (
                        <div className="flex flex-col gap-5 md:gap-7 items-center text-center max-w-2xl mx-auto w-full pt-[28vh] pb-[28vh]">
                          {lyrics.map((line, i) => {
                            const isSynced = lyricsType === 'synced';
                            const isActive = isSynced && i === activeLyricIndex;
                            const isPast = isSynced && activeLyricIndex >= 0 && i < activeLyricIndex;

                            if (line.isBreak) {
                              return (
                                <div
                                  key={`break-${i}`}
                                  ref={(el) => {
                                    lyricLineRefs.current[i] = el;
                                  }}
                                  className={cn(
                                    'flex items-center justify-center gap-2 py-2 transition-all duration-300',
                                    isActive ? 'opacity-100 scale-110' : 'opacity-25 scale-90'
                                  )}
                                >
                                  <Music2 className={cn('w-4 h-4 text-white', isActive && 'animate-pulse')} />
                                  <span className={cn('w-1.5 h-1.5 rounded-full bg-white', isActive && 'animate-bounce')} />
                                  <span className={cn('w-1.5 h-1.5 rounded-full bg-white', isActive && 'animate-bounce [animation-delay:120ms]')} />
                                  <span className={cn('w-1.5 h-1.5 rounded-full bg-white', isActive && 'animate-bounce [animation-delay:240ms]')} />
                                </div>
                              );
                            }

                            return (
                              <div
                                key={`${i}-${line.time ?? 'p'}`}
                                ref={(el) => {
                                  lyricLineRefs.current[i] = el;
                                }}
                                onClick={() => {
                                  if (isSynced && line.time !== undefined) {
                                    const targetTime = Math.max(0, line.time - currentLyricOffset);
                                    autoScrollPausedUntilRef.current = 0;
                                    setIsUserScrollingLyrics(false);
                                    setClockAnchor(targetTime, usePlayerStore.getState().isPlaying, false);
                                    setProgress(targetTime);
                                    setActiveLyricIndex(i);
                                    if (playerRef.current && isPlayerReadyRef.current) {
                                      playerRef.current.seekTo(targetTime, true);
                                    }
                                    updateMediaSessionPosition(targetTime);
                                  }
                                }}
                                className={cn(
                                  'lyric-line px-2 text-2xl md:text-3xl font-bold leading-snug transition-all duration-200 ease-out origin-center select-none',
                                  isSynced
                                    ? isActive
                                      ? 'text-white scale-[1.04] drop-shadow-[0_2px_12px_rgba(255,255,255,0.22)] cursor-pointer'
                                      : isPast
                                        ? 'text-white/45 scale-100 cursor-pointer hover:text-white/75'
                                        : 'text-white/30 scale-100 cursor-pointer hover:text-white/65'
                                    : 'text-white/90 scale-100'
                                )}
                              >
                                {isActive && line.words?.length ? (
                                  line.words.map((w, wi) => (
                                    <span
                                      key={wi}
                                      className={cn(
                                        'transition-colors duration-100',
                                        wi <= activeWordIndex ? 'text-white' : 'text-white/45'
                                      )}
                                    >
                                      {w.text}{' '}
                                    </span>
                                  ))
                                ) : (
                                  line.text
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex flex-col items-center justify-center gap-4 h-full">
                          <div className="w-8 h-8 border-4 border-white/20 border-t-white rounded-full animate-spin" />
                          <span className="text-white/50 text-lg font-medium tracking-wide">
                            Memuat lirik sinkron...
                          </span>
                        </div>
                      )}
                    </div>

                    <AnimatePresence>
                      {isUserScrollingLyrics && lyricsType === 'synced' && activeLyricIndex >= 0 && (
                        <motion.div
                          initial={{ opacity: 0, y: 14, scale: 0.9 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 10, scale: 0.9 }}
                          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                          className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20"
                        >
                          <motion.button
                            type="button"
                            whileTap={{ scale: 0.93 }}
                            onClick={handleJumpToActiveLyric}
                            className="px-4 py-1.5 rounded-full bg-white text-black text-xs font-semibold shadow-xl hover:bg-white/90 transition"
                          >
                            Ikuti lirik aktif
                          </motion.button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                ) : activePanel === 'upnext' ? (
                  <motion.div
                    key="upnext-panel"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 12 }}
                    transition={{ duration: 0.2 }}
                    className="absolute inset-0 flex flex-col bg-black/25 rounded-2xl border border-white/10 p-4 overflow-hidden"
                  >
                    <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10 shrink-0">
                      <div>
                        <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                          <Sparkles className="w-4 h-4 text-[#A78BFA]" />
                          Antrian Berikutnya
                        </h3>
                        <p className="text-[11px] text-white/50">
                          {upcomingTracks.length} lagu siap diputar tanpa duplikat
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={toggleAutoplaySimilar}
                          className={cn(
                            'px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors',
                            autoplaySimilar
                              ? 'bg-[#A78BFA]/20 text-[#C4B5FD] border-[#A78BFA]/40'
                              : 'bg-white/5 text-white/50 border-white/10'
                          )}
                        >
                          Auto se-genre: {autoplaySimilar ? 'ON' : 'OFF'}
                        </button>
                        <button
                          aria-label="Cari ulang lagu se-genre"
                          onClick={handleRefreshRadio}
                          disabled={isFetchingUpNext}
                          className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white disabled:opacity-50 transition-colors"
                          title="Segarkan rekomendasi se-genre"
                        >
                          <RefreshCw
                            className={cn('w-4 h-4', isFetchingUpNext && 'animate-spin')}
                          />
                        </button>
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto no-scrollbar pt-3 space-y-1.5">
                      {upNextError && (
                        <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2 mb-2">
                          {upNextError}
                        </div>
                      )}

                      <AnimatePresence mode="popLayout" initial={false}>
                        {upcomingTracks.map((track, i) => {
                          const actualIndex = queueIndex + 1 + i;
                          const itemThumb = getHighResImage(
                            track.thumbnails?.[track.thumbnails.length - 1]?.url,
                            120
                          );
                          const itemArtist = getArtistNames(track);

                          return (
                            <motion.div
                              layout
                              key={`${track.videoId}-${actualIndex}`}
                              initial={{ opacity: 0, y: 10 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, x: -24, scale: 0.96 }}
                              transition={{
                                duration: 0.2,
                                delay: Math.min(i * 0.025, 0.2),
                                layout: { type: 'spring', stiffness: 380, damping: 32 },
                              }}
                              whileTap={{ scale: 0.98 }}
                              onClick={() => {
                                userPausedRef.current = false;
                                playAtIndex(actualIndex);
                              }}
                              className="flex items-center gap-3 p-2 rounded-xl hover:bg-white/10 cursor-pointer transition-colors group"
                            >
                              <div className="relative w-10 h-10 rounded-lg overflow-hidden shrink-0 bg-white/5">
                                <Image
                                  src={itemThumb}
                                  alt={track.name}
                                  fill
                                  sizes="40px"
                                  className="object-cover group-hover:scale-105 transition-transform duration-300"
                                />
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-white truncate">
                                  {track.name}
                                </p>
                                <p className="text-xs text-white/50 truncate">
                                  {itemArtist}
                                  {track.duration ? ` • ${formatTime(track.duration)}` : ''}
                                </p>
                              </div>
                              <motion.button
                                aria-label={`Hapus ${track.name} dari antrian`}
                                whileTap={{ scale: 0.8 }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeFromQueue(actualIndex);
                                }}
                                className="p-1.5 text-white/40 hover:text-white transition-colors"
                              >
                                <X className="w-4 h-4" />
                              </motion.button>
                            </motion.div>
                          );
                        })}
                      </AnimatePresence>

                      {isFetchingUpNext && (
                        <div className="flex items-center justify-center gap-2 py-6 text-white/60 text-xs">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Mencari lagu se-genre yang belum diputar...</span>
                        </div>
                      )}

                      {!isFetchingUpNext && upcomingTracks.length === 0 && (
                        <div className="text-center py-8 text-white/50 text-xs space-y-3">
                          <p>Antrian berikutnya masih kosong.</p>
                          <button
                            onClick={() => void prefetchUpNext(true)}
                            className="px-4 py-2 rounded-full bg-white text-black font-semibold text-xs hover:bg-white/90 transition"
                          >
                            Cari lagu se-genre sekarang
                          </button>
                        </div>
                      )}
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key={`cover-image-${currentTrack.videoId}`}
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{
                      opacity: 1,
                      scale: isPlaying ? 1 : 0.9,
                    }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    transition={{ type: 'spring', damping: 24, stiffness: 260 }}
                    className={cn(
                      'w-full aspect-square rounded-2xl overflow-hidden mx-auto max-w-[360px] transition-shadow duration-500',
                      isPlaying
                        ? 'shadow-[0_24px_60px_rgba(0,0,0,0.65)]'
                        : 'shadow-[0_10px_28px_rgba(0,0,0,0.4)]'
                    )}
                  >
                    <Image
                      src={thumbnail}
                      alt={currentTrack.name}
                      width={500}
                      height={500}
                      className="w-full h-full object-cover"
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Controls Area */}
            <div className="mt-6 shrink-0">
              <div className="flex justify-between items-center mb-5">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={currentTrack.videoId}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.25 }}
                    className="min-w-0 flex-1 pr-4"
                  >
                    <MarqueeText
                      text={currentTrack.name}
                      className="text-2xl font-bold text-white mb-1"
                    />
                    <MarqueeText text={artistName} className="text-lg text-white/60" />
                  </motion.div>
                </AnimatePresence>
                <div className="flex items-center gap-3">
                  <motion.button
                    aria-label="Tambahkan ke playlist"
                    whileTap={{ scale: 0.86 }}
                    whileHover={{ scale: 1.08 }}
                    onClick={() => setTrackToAdd(currentTrack)}
                    className="p-2 text-white/80 hover:text-white transition"
                  >
                    <ListPlus className="w-7 h-7" />
                  </motion.button>
                  <motion.button
                    aria-label={isLiked ? 'Hapus suka' : 'Sukai lagu'}
                    whileTap={{ scale: 0.82 }}
                    whileHover={{ scale: 1.08 }}
                    onClick={handleLike}
                    className="relative p-2 text-white transition"
                  >
                    {likePulseKey > 0 && isLiked && (
                      <motion.span
                        key={`exp-ring-${likePulseKey}`}
                        initial={{ scale: 0.55, opacity: 0.75 }}
                        animate={{ scale: 1.75, opacity: 0 }}
                        transition={{ duration: 0.45, ease: 'easeOut' }}
                        className="absolute inset-1 rounded-full border-2 border-[#FA243C] pointer-events-none"
                      />
                    )}
                    <motion.span
                      key={isLiked ? `exp-liked-${likePulseKey}` : 'exp-unliked'}
                      initial={isLiked && likePulseKey > 0 ? { scale: 0.7 } : false}
                      animate={isLiked && likePulseKey > 0 ? { scale: [1, 1.38, 0.9, 1] } : { scale: 1 }}
                      transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                      className="flex items-center justify-center"
                    >
                      <Heart
                        className={cn(
                          'w-7 h-7 transition-colors duration-200',
                          isLiked && 'fill-[#FA243C] text-[#FA243C]'
                        )}
                      />
                    </motion.span>
                  </motion.button>
                </div>
              </div>

              {/* Progress Bar with filled active track */}
              <div className="mb-5">
                <input
                  type="range"
                  min={0}
                  max={duration || 100}
                  step={0.1}
                  value={Math.min(progress || 0, duration || 100)}
                  onChange={handleSeek}
                  className="seek-slider w-full cursor-pointer"
                  style={{
                    background: `linear-gradient(to right, #C4B5FD 0%, #FFFFFF ${progressPercent}%, rgba(255,255,255,0.2) ${progressPercent}%)`,
                  }}
                />
                <div className="flex justify-between text-xs text-white/50 mt-2 font-mono">
                  <span>{formatTime(progress)}</span>
                  <span>{formatTime(duration)}</span>
                </div>
              </div>

              {/* Playback Controls */}
              <div className="flex justify-between items-center mb-6 px-2">
                <motion.button
                  aria-label="Acak antrian"
                  whileTap={{ scale: 0.82 }}
                  whileHover={{ scale: 1.08 }}
                  onClick={toggleShuffle}
                  className={cn(
                    'transition relative p-2',
                    isShuffle ? 'text-[#A78BFA]' : 'text-white/80 hover:text-white'
                  )}
                >
                  <Shuffle className="w-6 h-6" />
                  <AnimatePresence>
                    {isShuffle && (
                      <motion.span
                        initial={{ scale: 0, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0, opacity: 0 }}
                        className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#A78BFA]"
                      />
                    )}
                  </AnimatePresence>
                </motion.button>
                <motion.button
                  aria-label="Lagu sebelumnya"
                  whileTap={{ scale: 0.86, x: -4 }}
                  whileHover={{ scale: 1.08 }}
                  transition={{ type: 'spring', stiffness: 460, damping: 24 }}
                  onClick={() => {
                    userPausedRef.current = false;
                    playPrev();
                  }}
                  className="text-white hover:text-white/80 transition p-1"
                >
                  <SkipBack className="w-10 h-10 fill-current" />
                </motion.button>
                <motion.button
                  aria-label={isPlaying ? 'Jeda' : 'Putar'}
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.9 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 22 }}
                  onClick={handleTogglePlay}
                  className="w-20 h-20 flex items-center justify-center bg-white text-black rounded-full shadow-[0_12px_32px_rgba(255,255,255,0.18)]"
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={isPlaying ? 'hero-pause' : 'hero-play'}
                      initial={{ opacity: 0, scale: 0.6, rotate: -18 }}
                      animate={{ opacity: 1, scale: 1, rotate: 0 }}
                      exit={{ opacity: 0, scale: 0.6, rotate: 18 }}
                      transition={{ duration: 0.14 }}
                      className="flex items-center justify-center"
                    >
                      {isPlaying ? (
                        <Pause className="w-10 h-10 fill-current" />
                      ) : (
                        <Play className="w-10 h-10 fill-current ml-1" />
                      )}
                    </motion.span>
                  </AnimatePresence>
                </motion.button>
                <motion.button
                  aria-label="Lagu berikutnya"
                  whileTap={{ scale: 0.86, x: 4 }}
                  whileHover={{ scale: 1.08 }}
                  transition={{ type: 'spring', stiffness: 460, damping: 24 }}
                  onClick={() => {
                    userPausedRef.current = false;
                    void playNext();
                  }}
                  className="text-white hover:text-white/80 transition p-1"
                >
                  <SkipForward className="w-10 h-10 fill-current" />
                </motion.button>
                <motion.button
                  aria-label="Mode ulang"
                  whileTap={{ scale: 0.82 }}
                  whileHover={{ scale: 1.08 }}
                  onClick={toggleRepeat}
                  className={cn(
                    'transition relative p-2',
                    repeatMode !== 'off' ? 'text-[#A78BFA]' : 'text-white/80 hover:text-white'
                  )}
                >
                  {repeatMode === 'one' ? (
                    <Repeat1 className="w-6 h-6" />
                  ) : (
                    <Repeat className="w-6 h-6" />
                  )}
                  <AnimatePresence>
                    {repeatMode !== 'off' && (
                      <motion.span
                        initial={{ scale: 0, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0, opacity: 0 }}
                        className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#A78BFA]"
                      />
                    )}
                  </AnimatePresence>
                </motion.button>
              </div>

              {/* Bottom Actions with sliding active pill */}
              <div className="flex justify-between items-center px-3 py-2 bg-white/5 rounded-2xl border border-white/5">
                <motion.button
                  whileTap={{ scale: 0.92 }}
                  onClick={() => setActivePanel(activePanel === 'upnext' ? 'cover' : 'upnext')}
                  className={cn(
                    'relative isolate flex-1 py-2.5 rounded-xl transition-colors flex flex-col items-center gap-1',
                    activePanel === 'upnext' ? 'text-[#C4B5FD]' : 'text-white/75 hover:text-white'
                  )}
                >
                  {activePanel === 'upnext' && (
                    <motion.span
                      layoutId="player-panel-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-xl bg-white/10 -z-10"
                    />
                  )}
                  <ListMusic className="w-5 h-5" />
                  <span className="text-[10px] uppercase tracking-wider">Up Next</span>
                </motion.button>
                <motion.button
                  whileTap={{ scale: 0.92 }}
                  onClick={() => setActivePanel(activePanel === 'lyrics' ? 'cover' : 'lyrics')}
                  className={cn(
                    'relative isolate flex-1 py-2.5 rounded-xl transition-colors flex flex-col items-center gap-1',
                    activePanel === 'lyrics' ? 'text-[#C4B5FD]' : 'text-white/75 hover:text-white'
                  )}
                >
                  {activePanel === 'lyrics' && (
                    <motion.span
                      layoutId="player-panel-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-xl bg-white/10 -z-10"
                    />
                  )}
                  <Mic2 className="w-5 h-5" />
                  <span className="text-[10px] uppercase tracking-wider">Lyrics</span>
                </motion.button>
                <motion.button
                  disabled={!artistId}
                  whileTap={artistId ? { scale: 0.92 } : undefined}
                  onClick={() => {
                    if (artistId) {
                      setExpanded(false);
                      router.push(`/artist/${artistId}`);
                    }
                  }}
                  className={cn(
                    'relative flex-1 py-2.5 rounded-xl transition-colors flex flex-col items-center gap-1',
                    artistId
                      ? 'text-white/75 hover:text-white'
                      : 'text-white/30 cursor-not-allowed'
                  )}
                >
                  <User className="w-5 h-5" />
                  <span className="text-[10px] uppercase tracking-wider">Lihat Artis</span>
                </motion.button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
