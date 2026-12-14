import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { HistoryItem, RepeatMode, Track } from './types';
import {
  getPrimaryArtistId,
  getPrimaryArtistName,
  getTrackSignature,
  normalizeTrack,
  shuffleArray,
} from './trackUtils';

export type { ArtistRef, HistoryItem, RepeatMode, ThumbnailRef, Track } from './types';

interface SeekRequest {
  time: number;
  seq: number;
}

interface PlayerState {
  currentTrack: Track | null;
  queue: Track[];
  queueIndex: number;
  isPlaying: boolean;
  isExpanded: boolean;
  volume: number;
  progress: number;
  duration: number;
  playContext: 'playlist' | 'similar';
  isShuffle: boolean;
  repeatMode: RepeatMode;
  autoplaySimilar: boolean;
  radioSeed: Track | null;
  isFetchingUpNext: boolean;
  upNextError: string | null;
  seekRequest: SeekRequest | null;
  sessionPlayedIds: string[];
  sessionPlayedSignatures: string[];
  trackToAdd: Track | null;
  history: HistoryItem[];
  playCounts: Record<string, number>;
  lyricOffsets: Record<string, number>;
  dominantColor: string | null;

  playTrack: (track: Track, queue?: Track[], context?: 'playlist' | 'similar') => void;
  playNext: (options?: { fromEnded?: boolean }) => Promise<void>;
  playPrev: () => void;
  playAtIndex: (index: number) => void;
  removeFromQueue: (index: number) => void;
  clearUpcomingQueue: () => void;
  prefetchUpNext: (force?: boolean) => Promise<Track[]>;
  requestSeek: (time: number) => void;
  togglePlay: () => void;
  toggleShuffle: () => void;
  toggleRepeat: () => void;
  toggleAutoplaySimilar: () => void;
  setPlaying: (playing: boolean) => void;
  setExpanded: (expanded: boolean) => void;
  setProgress: (progress: number) => void;
  setDuration: (duration: number) => void;
  setVolume: (volume: number) => void;
  setLyricOffset: (videoId: string, offsetSec: number) => void;
  addToQueue: (track: Track) => void;
  setTrackToAdd: (track: Track | null) => void;
  setDominantColor: (color: string | null) => void;
}

const MAX_HISTORY = 500;
const MAX_SESSION_MEMORY = 150;
const MAX_PERSISTED_QUEUE = 80;
const PREFETCH_THRESHOLD = 3;

let activeSessionToken = 0;
let inFlightUpNext: { token: number; promise: Promise<Track[]> } | null = null;
let seekSeq = 0;

function appendHistoryAndCounts(
  state: Pick<PlayerState, 'history' | 'playCounts' | 'sessionPlayedIds' | 'sessionPlayedSignatures'>,
  track: Track
) {
  const newHistoryItem: HistoryItem = { track, playedAt: Date.now() };
  const filteredHistory = state.history.filter((h) => h.track.videoId !== track.videoId);
  const history = [newHistoryItem, ...filteredHistory].slice(0, MAX_HISTORY);

  const playCounts = { ...state.playCounts };
  playCounts[track.videoId] = (playCounts[track.videoId] || 0) + 1;

  const sig = getTrackSignature(track);
  const sessionPlayedIds = [
    ...state.sessionPlayedIds.filter((id) => id !== track.videoId),
    track.videoId,
  ].slice(-MAX_SESSION_MEMORY);

  const sessionPlayedSignatures =
    sig !== '::'
      ? [...state.sessionPlayedSignatures.filter((s) => s !== sig), sig].slice(-MAX_SESSION_MEMORY)
      : state.sessionPlayedSignatures;

  return { history, playCounts, sessionPlayedIds, sessionPlayedSignatures };
}

function dedupeQueueKeepTrack(tracks: Track[], requiredTrack: Track): Track[] {
  const seen = new Set<string>();
  const result: Track[] = [];
  for (const t of tracks) {
    if (!seen.has(t.videoId)) {
      seen.add(t.videoId);
      result.push(t);
    }
  }
  if (!seen.has(requiredTrack.videoId)) {
    result.unshift(requiredTrack);
  }
  return result;
}

function getSliceForPersist(queue: Track[], queueIndex: number) {
  if (queue.length <= MAX_PERSISTED_QUEUE) {
    return { queue, queueIndex };
  }
  const safeIndex = Math.max(0, Math.min(queueIndex, queue.length - 1));
  const halfBefore = 20;
  let start = Math.max(0, safeIndex - halfBefore);
  let end = start + MAX_PERSISTED_QUEUE;
  if (end > queue.length) {
    end = queue.length;
    start = Math.max(0, end - MAX_PERSISTED_QUEUE);
  }
  return {
    queue: queue.slice(start, end),
    queueIndex: safeIndex - start,
  };
}

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set, get) => ({
      currentTrack: null,
      queue: [],
      queueIndex: -1,
      isPlaying: false,
      isExpanded: false,
      volume: 100,
      progress: 0,
      duration: 0,
      playContext: 'similar',
      isShuffle: false,
      repeatMode: 'off',
      autoplaySimilar: true,
      radioSeed: null,
      isFetchingUpNext: false,
      upNextError: null,
      seekRequest: null,
      sessionPlayedIds: [],
      sessionPlayedSignatures: [],
      trackToAdd: null,
      history: [],
      playCounts: {},
      lyricOffsets: {},
      dominantColor: null,

      playTrack: (rawTrack, rawQueue, context = 'similar') => {
        const track = normalizeTrack(rawTrack);
        if (!track) return;

        activeSessionToken += 1;
        inFlightUpNext = null;

        const normalizedQueue = rawQueue
          ? rawQueue
              .map((t) => normalizeTrack(t))
              .filter((t): t is Track => Boolean(t))
          : [];

        let queue =
          normalizedQueue.length > 0
            ? dedupeQueueKeepTrack(normalizedQueue, track)
            : [track];

        let queueIndex = queue.findIndex((t) => t.videoId === track.videoId);
        if (queueIndex < 0) {
          queue = [track, ...queue];
          queueIndex = 0;
        }

        // Preserve shuffle preference when starting a multi-track queue
        if (get().isShuffle && queue.length > 2) {
          const before = queue.slice(0, queueIndex);
          const current = queue[queueIndex];
          const after = shuffleArray(queue.slice(queueIndex + 1));
          queue = [...before, current, ...after];
        }

        const state = get();
        const tracking = appendHistoryAndCounts(state, track);

        set({
          currentTrack: track,
          isPlaying: true,
          queue,
          queueIndex,
          progress: 0,
          duration: track.duration || 0,
          playContext: context,
          radioSeed: track,
          isFetchingUpNext: false,
          upNextError: null,
          ...tracking,
        });

        const remaining = queue.length - 1 - queueIndex;
        if ((context === 'similar' || state.autoplaySimilar) && remaining <= PREFETCH_THRESHOLD) {
          void get().prefetchUpNext(true);
        }
      },

      prefetchUpNext: async (force = false) => {
        const state = get();
        const {
          currentTrack,
          queue,
          queueIndex,
          playContext,
          autoplaySimilar,
          radioSeed,
          history,
          sessionPlayedIds,
          sessionPlayedSignatures,
        } = state;

        if (!currentTrack) return [];
        if (!force && playContext !== 'similar' && !autoplaySimilar) return [];

        const remaining = queue.length - 1 - queueIndex;
        if (!force && remaining > PREFETCH_THRESHOLD) return [];

        const sessionToken = activeSessionToken;
        if (inFlightUpNext && inFlightUpNext.token === sessionToken) {
          return inFlightUpNext.promise;
        }

        const seed = radioSeed || currentTrack;

        // Build comprehensive exclusions: everything queued + session played + recent history
        const excludeIds = new Set<string>();
        const excludeSigs = new Set<string>();

        for (const t of queue) {
          excludeIds.add(t.videoId);
          const s = getTrackSignature(t);
          if (s !== '::') excludeSigs.add(s);
        }
        for (const id of sessionPlayedIds.slice(-80)) {
          excludeIds.add(id);
        }
        for (const sig of sessionPlayedSignatures.slice(-80)) {
          excludeSigs.add(sig);
        }
        for (const h of history.slice(0, 60)) {
          if (h?.track?.videoId) {
            excludeIds.add(h.track.videoId);
            const s = getTrackSignature(h.track);
            if (s !== '::') excludeSigs.add(s);
          }
        }
        excludeIds.add(currentTrack.videoId);
        const currentSig = getTrackSignature(currentTrack);
        if (currentSig !== '::') excludeSigs.add(currentSig);

        const recentArtistSlice = queue.slice(Math.max(0, queueIndex - 3), queueIndex + 1);
        const recentArtists = Array.from(
          new Set(
            recentArtistSlice
              .map((t) => getPrimaryArtistName(t))
              .filter((name) => name && name !== 'Unknown Artist')
          )
        );
        const tailTrack = queue[queue.length - 1];
        if (tailTrack) {
          const tailArtist = getPrimaryArtistName(tailTrack);
          if (tailArtist && tailArtist !== 'Unknown Artist' && !recentArtists.includes(tailArtist)) {
            recentArtists.push(tailArtist);
          }
        }

        const fetchPromise = (async () => {
          set({ isFetchingUpNext: true, upNextError: null });
          try {
            const res = await fetch('/api/upnext', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                videoId: currentTrack.videoId,
                seedId: seed.videoId,
                seedTitle: seed.name,
                seedArtist: getPrimaryArtistName(seed),
                seedArtistId: getPrimaryArtistId(seed) || getPrimaryArtistId(currentTrack),
                excludeIds: Array.from(excludeIds).slice(-120),
                excludeSignatures: Array.from(excludeSigs).slice(-120),
                recentArtists: recentArtists.slice(-6),
                limit: 18,
              }),
            });

            if (!res.ok) {
              throw new Error(`HTTP ${res.status}`);
            }

            const payload = await res.json();
            const rawList = Array.isArray(payload) ? payload : Array.isArray(payload?.tracks) ? payload.tracks : [];

            // Discard if user switched sessions while fetch was running
            if (sessionToken !== activeSessionToken) {
              return [];
            }

            const latest = get();
            const existingIds = new Set(latest.queue.map((t) => t.videoId));
            const existingSigs = new Set(
              latest.queue.map((t) => getTrackSignature(t)).filter((s) => s !== '::')
            );
            const recentHistIds = new Set(latest.sessionPlayedIds.slice(-80));
            const recentHistSigs = new Set(latest.sessionPlayedSignatures.slice(-80));

            const freshTracks: Track[] = [];
            for (const item of rawList) {
              const norm = normalizeTrack(item);
              if (!norm) continue;
              if (existingIds.has(norm.videoId)) continue;
              if (recentHistIds.has(norm.videoId)) continue;
              const sig = getTrackSignature(norm);
              if (sig !== '::' && (existingSigs.has(sig) || recentHistSigs.has(sig))) continue;
              existingIds.add(norm.videoId);
              if (sig !== '::') existingSigs.add(sig);
              freshTracks.push(norm);
            }

            if (freshTracks.length > 0) {
              set((prev) => ({
                queue: [...prev.queue, ...freshTracks],
                isFetchingUpNext: false,
                upNextError: null,
              }));
            } else {
              set({ isFetchingUpNext: false });
            }

            return freshTracks;
          } catch (e) {
            console.error('Prefetch UpNext failed:', e);
            if (sessionToken === activeSessionToken) {
              set({
                isFetchingUpNext: false,
                upNextError: 'Gagal memuat lagu se-genre berikutnya',
              });
            }
            return [];
          } finally {
            if (inFlightUpNext?.token === sessionToken) {
              inFlightUpNext = null;
            }
          }
        })();

        inFlightUpNext = { token: sessionToken, promise: fetchPromise };
        return fetchPromise;
      },

      playNext: async (options) => {
        const state = get();
        const { queue, queueIndex, playContext, autoplaySimilar, repeatMode, isShuffle, currentTrack } = state;

        if (options?.fromEnded && repeatMode === 'one' && currentTrack) {
          seekSeq += 1;
          set({
            progress: 0,
            isPlaying: true,
            seekRequest: { time: 0, seq: seekSeq },
          });
          return;
        }

        if (queueIndex < queue.length - 1) {
          const nextIndex = queueIndex + 1;
          const nextTrack = queue[nextIndex];
          const tracking = appendHistoryAndCounts(state, nextTrack);

          set({
            currentTrack: nextTrack,
            queueIndex: nextIndex,
            isPlaying: true,
            progress: 0,
            duration: nextTrack.duration || 0,
            ...tracking,
          });

          const remaining = queue.length - 1 - nextIndex;
          if ((playContext === 'similar' || autoplaySimilar) && remaining <= PREFETCH_THRESHOLD) {
            void get().prefetchUpNext(false);
          }
          return;
        }

        // End of current queue
        if (repeatMode === 'all' && queue.length > 0) {
          let nextQueue = queue;
          if (isShuffle && queue.length > 1) {
            const shuffled = shuffleArray(queue);
            if (currentTrack && shuffled[0]?.videoId === currentTrack.videoId) {
              const swapIdx = shuffled.length - 1;
              [shuffled[0], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[0]];
            }
            nextQueue = shuffled;
          }
          const nextTrack = nextQueue[0];
          const tracking = appendHistoryAndCounts(get(), nextTrack);
          set({
            queue: nextQueue,
            currentTrack: nextTrack,
            queueIndex: 0,
            isPlaying: true,
            progress: 0,
            duration: nextTrack.duration || 0,
            ...tracking,
          });
          return;
        }

        if ((playContext === 'similar' || autoplaySimilar) && currentTrack) {
          const fresh = await get().prefetchUpNext(true);
          const afterState = get();
          if (fresh.length > 0 && afterState.queueIndex < afterState.queue.length - 1) {
            const nextIndex = afterState.queueIndex + 1;
            const nextTrack = afterState.queue[nextIndex];
            const tracking = appendHistoryAndCounts(afterState, nextTrack);
            set({
              currentTrack: nextTrack,
              queueIndex: nextIndex,
              isPlaying: true,
              progress: 0,
              duration: nextTrack.duration || 0,
              ...tracking,
            });
            return;
          }
        }

        set({ isPlaying: false, progress: 0 });
      },

      playPrev: () => {
        const state = get();
        const { queue, queueIndex, progress, currentTrack } = state;

        if (progress > 3 || queueIndex <= 0) {
          if (currentTrack) {
            seekSeq += 1;
            set({
              progress: 0,
              seekRequest: { time: 0, seq: seekSeq },
            });
          }
          return;
        }

        const prevIndex = queueIndex - 1;
        const prevTrack = queue[prevIndex];
        const tracking = appendHistoryAndCounts(state, prevTrack);

        set({
          currentTrack: prevTrack,
          queueIndex: prevIndex,
          isPlaying: true,
          progress: 0,
          duration: prevTrack.duration || 0,
          ...tracking,
        });
      },

      playAtIndex: (index) => {
        const state = get();
        if (index < 0 || index >= state.queue.length) return;
        const target = state.queue[index];
        const tracking = appendHistoryAndCounts(state, target);

        set({
          currentTrack: target,
          queueIndex: index,
          isPlaying: true,
          progress: 0,
          duration: target.duration || 0,
          ...tracking,
        });

        const remaining = state.queue.length - 1 - index;
        if ((state.playContext === 'similar' || state.autoplaySimilar) && remaining <= PREFETCH_THRESHOLD) {
          void get().prefetchUpNext(false);
        }
      },

      removeFromQueue: (index) => {
        set((state) => {
          if (index < 0 || index >= state.queue.length || index === state.queueIndex) {
            return state;
          }
          const nextQueue = state.queue.filter((_, i) => i !== index);
          const nextIndex = index < state.queueIndex ? state.queueIndex - 1 : state.queueIndex;
          return { queue: nextQueue, queueIndex: nextIndex };
        });
      },

      clearUpcomingQueue: () => {
        set((state) => {
          if (state.queueIndex < 0 || state.queueIndex >= state.queue.length) return state;
          return {
            queue: state.queue.slice(0, state.queueIndex + 1),
          };
        });
      },

      requestSeek: (time) => {
        seekSeq += 1;
        set({ progress: time, seekRequest: { time, seq: seekSeq } });
      },

      togglePlay: () => set((state) => ({ isPlaying: !state.isPlaying })),

      toggleShuffle: () =>
        set((state) => {
          const nextShuffle = !state.isShuffle;
          if (nextShuffle && state.queueIndex >= 0 && state.queue.length > state.queueIndex + 2) {
            const beforeAndCurrent = state.queue.slice(0, state.queueIndex + 1);
            const upcoming = shuffleArray(state.queue.slice(state.queueIndex + 1));
            return {
              isShuffle: true,
              queue: [...beforeAndCurrent, ...upcoming],
            };
          }
          return { isShuffle: nextShuffle };
        }),

      toggleRepeat: () =>
        set((state) => {
          const order: RepeatMode[] = ['off', 'all', 'one'];
          const next = order[(order.indexOf(state.repeatMode) + 1) % order.length];
          return { repeatMode: next };
        }),

      toggleAutoplaySimilar: () =>
        set((state) => {
          const next = !state.autoplaySimilar;
          return { autoplaySimilar: next };
        }),

      setPlaying: (playing) => set({ isPlaying: playing }),
      setExpanded: (expanded) => set({ isExpanded: expanded }),
      setProgress: (progress) => set({ progress }),
      setDuration: (duration) => set({ duration }),
      setVolume: (volume) => set({ volume }),

      setLyricOffset: (videoId, offsetSec) =>
        set((state) => {
          if (!videoId || !Number.isFinite(offsetSec)) return state;
          const clamped = Math.max(-30, Math.min(30, Math.round(offsetSec * 10) / 10));
          const next = { ...state.lyricOffsets };
          if (clamped === 0) {
            delete next[videoId];
          } else {
            next[videoId] = clamped;
          }
          return { lyricOffsets: next };
        }),

      addToQueue: (rawTrack) => {
        const track = normalizeTrack(rawTrack);
        if (!track) return;
        set((state) => {
          if (state.queue.some((t) => t.videoId === track.videoId)) {
            return state;
          }
          return { queue: [...state.queue, track] };
        });
      },

      setTrackToAdd: (rawTrack) => {
        const track = rawTrack ? normalizeTrack(rawTrack) : null;
        set({ trackToAdd: track });
      },

      setDominantColor: (color) => set({ dominantColor: color }),
    }),
    {
      name: 'player-storage',
      partialize: (state) => {
        const persistedQueue = getSliceForPersist(state.queue, state.queueIndex);
        return {
          currentTrack: state.currentTrack,
          queue: persistedQueue.queue,
          queueIndex: persistedQueue.queueIndex,
          progress: state.progress,
          duration: state.duration,
          playContext: state.playContext,
          radioSeed: state.radioSeed,
          isShuffle: state.isShuffle,
          repeatMode: state.repeatMode,
          autoplaySimilar: state.autoplaySimilar,
          history: state.history,
          playCounts: state.playCounts,
          lyricOffsets: state.lyricOffsets,
          volume: state.volume,
        };
      },
    }
  )
);
