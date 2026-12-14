'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Search, Library, User } from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '@/lib/utils';

export function BottomNav() {
  const pathname = usePathname();

  const navItems = [
    { name: 'Beranda', href: '/', icon: Home },
    { name: 'Mencari', href: '/search', icon: Search },
    { name: 'Pustaka', href: '/library', icon: Library },
    { name: 'Developer', href: '/developer', icon: User },
  ];

  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 bg-black/50 backdrop-blur-xl border-t border-white/5 pb-safe">
      <div className="flex justify-around items-center h-16 px-2">
        {navItems.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link
              key={item.name}
              href={item.href}
              className={cn(
                'flex flex-col items-center justify-center w-full h-full space-y-1 transition-colors duration-200',
                isActive ? 'text-white' : 'text-white/50 hover:text-white/85'
              )}
            >
              <motion.div
                whileTap={{ scale: 0.86 }}
                transition={{ type: 'spring', stiffness: 460, damping: 24 }}
                className={cn('relative isolate px-4 py-1 rounded-full', isActive && 'text-black')}
              >
                {isActive && (
                  <motion.span
                    layoutId="bottom-nav-active-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 bg-white rounded-full -z-10 shadow-[0_4px_16px_rgba(255,255,255,0.2)]"
                  />
                )}
                <motion.span
                  animate={{ scale: isActive ? 1.06 : 1 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                  className="flex items-center justify-center"
                >
                  <item.icon
                    className={cn('w-6 h-6', isActive && 'fill-current')}
                    strokeWidth={isActive ? 2.5 : 2}
                  />
                </motion.span>
              </motion.div>
              <span className="text-[10px] font-medium">{item.name}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
