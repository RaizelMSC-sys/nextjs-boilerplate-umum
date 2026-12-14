'use client';

import Image from 'next/image';
import { ChevronRight } from 'lucide-react';
import { motion } from 'motion/react';
import { getHighResImage } from '@/lib/utils';
import { useRouter } from 'next/navigation';
import { MarqueeText } from './MarqueeText';

export function ArtistItem({ artist }: { artist: any }) {
  const router = useRouter();
  const thumbnail = getHighResImage(artist.thumbnails?.[artist.thumbnails.length - 1]?.url, 200);

  return (
    <motion.div
      whileTap={{ scale: 0.985 }}
      transition={{ type: 'spring', stiffness: 460, damping: 30 }}
      className="flex items-center p-3 hover:bg-white/6 rounded-xl cursor-pointer group transition-colors duration-200"
      onClick={() => router.push(`/artist/${artist.artistId}`)}
    >
      <div className="relative w-12 h-12 rounded-full overflow-hidden shrink-0 bg-white/10">
        {thumbnail && (
          <Image
            src={thumbnail}
            alt={artist.name}
            fill
            sizes="48px"
            className="object-cover transition-transform duration-300 ease-out group-hover:scale-105"
          />
        )}
      </div>
      <div className="ml-4 flex-1 min-w-0 border-b border-white/5 pb-3 group-hover:border-transparent transition-colors">
        <MarqueeText text={artist.name} className="font-medium text-white" />
        <MarqueeText text="Artist" className="text-sm text-gray-400 mt-0.5" />
      </div>
      <ChevronRight className="w-5 h-5 text-white/30 group-hover:text-white/80 group-hover:translate-x-0.5 transition-all duration-200" />
    </motion.div>
  );
}
