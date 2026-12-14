'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import {
  ArrowLeft,
  Instagram,
  Coffee,
  Download,
  CheckCircle2,
  Smartphone,
  Globe,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { motion } from 'motion/react';
import { usePWAInstall } from '@/hooks/usePWAInstall';

interface ApkMeta {
  available: boolean;
  version: string | null;
  fileName: string | null;
  sizeBytes: number;
  downloadUrl: string | null;
  releaseUrl: string;
  publishedAt: string | null;
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

export default function DeveloperPage() {
  const router = useRouter();
  const { isInstalled, installPWA } = usePWAInstall();
  const [apkMeta, setApkMeta] = useState<ApkMeta | null>(null);
  const [loadingApk, setLoadingApk] = useState(true);
  const [nativeVersion, setNativeVersion] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.RaizelNative?.isNativeApp?.()) {
      setNativeVersion(window.RaizelNative.getAppVersion?.() || '1.0');
    }

    let cancelled = false;
    fetch('/api/apk?meta=1')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setApkMeta(data as ApkMeta);
      })
      .catch(() => {
        if (!cancelled) setApkMeta(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingApk(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const apkSizeLabel = apkMeta ? formatFileSize(apkMeta.sizeBytes) : '';

  return (
    <main className="min-h-screen pb-28">
      <div className="sticky top-0 z-10 bg-black/50 backdrop-blur-md pt-6 pb-4 px-4 flex items-center gap-4">
        <button
          onClick={() => router.back()}
          className="text-white hover:bg-white/10 p-2 rounded-full transition-colors"
        >
          <ArrowLeft className="w-6 h-6" />
        </button>
        <h1 className="text-xl font-medium text-white">Tentang</h1>
      </div>

      <div className="px-6 pt-6">
        <h2 className="text-[#4ADE80] text-sm font-medium mb-8">Lead Developer</h2>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="flex flex-col items-center text-center space-y-6"
        >
          {/* Blob Avatar */}
          <div className="relative w-48 h-48 mb-2">
            <div className="absolute inset-0 bg-[#1A2E23] rounded-[40%_60%_70%_30%_/_40%_50%_60%_50%] animate-[blob_8s_ease-in-out_infinite] scale-110" />
            <div className="absolute inset-0 bg-[#224032] rounded-[60%_40%_30%_70%_/_50%_60%_40%_50%] animate-[blob_8s_ease-in-out_infinite_reverse] scale-105" />
            <div className="relative w-full h-full rounded-[50%_50%_40%_60%_/_60%_40%_50%_50%] overflow-hidden border-2 border-[#4ADE80]/20 z-10">
              <Image
                src="/owner.jpg"
                alt="RazZev"
                fill
                sizes="192px"
                className="object-cover"
              />
            </div>
          </div>

          <div className="flex items-center justify-center gap-2 mb-2">
            <h2 className="text-2xl font-bold text-white">RazZev</h2>
            <CheckCircle2 className="w-6 h-6 text-blue-500 fill-blue-500/20" />
          </div>

          <p className="text-white/60 text-sm leading-relaxed max-w-sm">
            Platform streaming musik by RazZev gratis tanpa iklan. Nikmati jutaan lagu, buat daftar putar Anda sendiri, dan temukan musik baru setiap hari dengan kualitas audio premium tanpa batasan.
          </p>

          {/* Social Links Grid */}
          <div className="grid grid-cols-1 gap-3 w-full max-w-sm">
            <motion.a
              whileTap={{ scale: 0.96 }}
              href="https://www.instagram.com/ghaniyyAj"
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-col items-center justify-center gap-2 bg-[#1C1C1E] hover:bg-[#2C2C2E] p-4 rounded-2xl transition-colors"
            >
              <Instagram className="w-6 h-6 text-white" />
              <span className="text-[10px] text-white/70 font-medium">Instagram</span>
            </motion.a>
          </div>

          {/* Buy me a coffee */}
          <motion.a
            whileTap={{ scale: 0.97 }}
            href="https://saweria.co/sannnforums"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full max-w-sm flex items-center gap-4 bg-[#1C1C1E] hover:bg-[#2C2C2E] p-5 rounded-3xl transition-colors"
          >
            <div className="w-12 h-12 rounded-full bg-[#224032] flex items-center justify-center shrink-0">
              <Coffee className="w-6 h-6 text-[#4ADE80]" />
            </div>
            <div className="text-left">
              <div className="text-white font-medium">Like what I do?</div>
              <div className="text-white/50 text-sm">Buy me a coffee</div>
            </div>
          </motion.a>

          {/* Dual Mode: Android APK & Web / PWA */}
          <div className="w-full max-w-sm bg-[#1C1C1E]/90 border border-white/10 rounded-3xl p-4 space-y-3 text-left">
            <div className="flex items-center justify-between px-1">
              <div>
                <h3 className="text-sm font-bold text-white">Pilih Versi Aplikasi</h3>
                <p className="text-[11px] text-white/50">Bisa pakai Web atau APK Android</p>
              </div>
              {nativeVersion && (
                <span className="px-2.5 py-1 rounded-full text-[10px] font-semibold bg-[#4ADE80]/15 text-[#4ADE80] border border-[#4ADE80]/30">
                  APK Aktif v{nativeVersion}
                </span>
              )}
            </div>

            {/* Android APK Download */}
            {nativeVersion ? (
              <div className="flex items-center gap-3 p-3.5 rounded-2xl bg-[#4ADE80]/10 border border-[#4ADE80]/20">
                <div className="w-10 h-10 rounded-xl bg-[#4ADE80]/20 flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5 text-[#4ADE80]" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-white">Mode APK Android Aktif</p>
                  <p className="text-[11px] text-white/60">
                    Pemutaran latar belakang &amp; notifikasi layar kunci berjalan di service native.
                  </p>
                </div>
              </div>
            ) : (
              <motion.a
                whileTap={{ scale: 0.97 }}
                href={apkMeta?.available ? '/api/apk' : apkMeta?.releaseUrl || 'https://github.com/RaizelMSC-sys/nextjs-boilerplate-umum/releases'}
                target={apkMeta?.available ? undefined : '_blank'}
                rel={apkMeta?.available ? undefined : 'noopener noreferrer'}
                className="w-full flex items-center gap-3 p-3.5 rounded-2xl bg-gradient-to-r from-[#A78BFA] to-[#8B5CF6] text-black font-semibold hover:brightness-110 transition-all shadow-lg shadow-[#8B5CF6]/20"
              >
                <div className="w-10 h-10 rounded-xl bg-black/15 flex items-center justify-center shrink-0">
                  {loadingApk ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : apkMeta?.available ? (
                    <Download className="w-5 h-5" />
                  ) : (
                    <ExternalLink className="w-5 h-5" />
                  )}
                </div>
                <div className="flex-1 min-w-0 text-left">
                  <div className="text-sm font-bold leading-tight">
                    Download APK Android
                  </div>
                  <div className="text-[11px] text-black/75 font-medium truncate">
                    {loadingApk
                      ? 'Mengecek versi terbaru...'
                      : apkMeta?.available
                        ? `${apkMeta.version}${apkSizeLabel ? ` • ${apkSizeLabel}` : ''} • Background playback`
                        : 'Build otomatis via GitHub Releases (cek status)'}
                  </div>
                </div>
              </motion.a>
            )}

            {/* Web / PWA Option */}
            <motion.button
              whileTap={{ scale: 0.97 }}
              onClick={installPWA}
              className="w-full flex items-center gap-3 p-3.5 rounded-2xl bg-white/5 hover:bg-white/10 text-white border border-white/10 transition-colors"
            >
              <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                <Globe className="w-5 h-5 text-white/90" />
              </div>
              <div className="flex-1 min-w-0 text-left">
                <div className="text-sm font-semibold leading-tight">
                  {isInstalled ? 'Versi Web (PWA) Terinstal' : 'Versi Web / Install PWA'}
                </div>
                <div className="text-[11px] text-white/50 truncate">
                  Untuk iPhone (Safari), Desktop, atau tanpa install APK
                </div>
              </div>
            </motion.button>

            <p className="text-[11px] text-white/40 px-1 leading-relaxed">
              File <span className="text-white/60">.apk</span> khusus Android 8.0+ (izinkan &ldquo;Install dari sumber tidak dikenal&rdquo; saat membuka file). Pengguna iPhone tetap memakai versi Web / Add to Home Screen.
            </p>
          </div>
        </motion.div>
      </div>

      <style jsx global>{`
        @keyframes blob {
          0%, 100% { border-radius: 40% 60% 70% 30% / 40% 50% 60% 50%; }
          34% { border-radius: 70% 30% 50% 50% / 30% 30% 70% 70%; }
          67% { border-radius: 100% 60% 60% 100% / 100% 100% 60% 60%; }
        }
      `}</style>
    </main>
  );
}
