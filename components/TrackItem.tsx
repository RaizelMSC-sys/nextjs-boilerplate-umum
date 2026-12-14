'use client';

import { Track, usePlayerStore } from '@/lib/store';
import { MoreHorizontal, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import Image from 'next/image';
import { getHighResImage } from '@/lib/utils';
import { MarqueeText } from './MarqueeText';

export function TrackItem({
  track,
  queue,
  onRemove,
}: {
  track: Track;
  queue?: Track[];
  onRemove?: (track: Track) => void;
}) {
  const playTrack = usePlayerStore((state) => state.playTrack);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const setTrackToAdd = usePlayerStore((state) => state.setTrackToAdd);
  const isCurrent = currentTrack?.videoId === track.videoId;

  const thumbnail = getHighResImage(track.thumbnails?.[track.thumbnails.length - 1]?.url, 200);
  const artistName = Array.isArray(track.artist)
    ? track.artist.map((a) => a.name).join(', ')
    : track.artist?.name || 'Unknown Artist';

  return (
    <motion.div
      whileTap={{ scale: 0.985 }}
      transition={{ type: 'spring', stiffness: 460, damping: 30 }}
      className="flex items-center p-3 hover:bg-white/6 rounded-xl cursor-pointer group transition-colors duration-200"
      onClick={() => playTrack(track, queue)}
    >
      <div className="relative w-12 h-12 rounded-lg overflow-hidden shrink-0 bg-white/5">
        <Image
          src={thumbnail}
          alt={track.name}
          fill
          sizes="48px"
          className="object-cover transition-transform duration-300 ease-out group-hover:scale-105"
        />
        {isCurrent && (
          <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
            <div className="flex gap-[3px] items-end h-3.5">
              <div
                className="w-1 h-full rounded-full bg-[#FA243C] animate-eq-1"
                style={{ animationPlayState: isPlaying ? 'running' : 'paused' }}
              />
              <div
                className="w-1 h-full rounded-full bg-[#FA243C] animate-eq-2"
                style={{ animationPlayState: isPlaying ? 'running' : 'paused' }}
              />
              <div
                className="w-1 h-full rounded-full bg-[#FA243C] animate-eq-3"
                style={{ animationPlayState: isPlaying ? 'running' : 'paused' }}
              />
            </div>
          </div>
        )}
      </div>
      <div className="ml-4 flex-1 min-w-0 border-b border-white/5 pb-3 group-hover:border-transparent transition-colors">
        <MarqueeText
          text={track.name}
          className={`font-medium transition-colors duration-200 ${isCurrent ? 'text-[#FA243C]' : 'text-white'}`}
        />
        <MarqueeText text={artistName} className="text-sm text-gray-400 mt-0.5" />
      </div>
      <div className="flex items-center">
        {onRemove && (
          <motion.button
            whileTap={{ scale: 0.82 }}
            className="p-2 text-white/50 hover:text-red-500 transition-colors"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(track);
            }}
          >
            <Trash2 className="w-5 h-5" />
          </motion.button>
        )}
        <motion.button
          whileTap={{ scale: 0.82 }}
          className="p-2 text-white/50 hover:text-white transition-colors"
          onClick={(e) => {
            e.stopPropagation();
            setTrackToAdd(track);
          }}
        >
          <MoreHorizontal className="w-5 h-5" />
        </motion.button>
      </div>
    </motion.div>
  );
}
