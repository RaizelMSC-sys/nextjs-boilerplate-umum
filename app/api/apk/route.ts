import { NextRequest, NextResponse } from 'next/server';

const GITHUB_REPO = 'RaizelMSC-sys/nextjs-boilerplate-umum';
const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases`;
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
const FALLBACK_RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=5`;

interface GitHubAsset {
  name?: string;
  size?: number;
  browser_download_url?: string;
}

interface GitHubRelease {
  tag_name?: string;
  name?: string;
  html_url?: string;
  published_at?: string;
  assets?: GitHubAsset[];
}

async function fetchLatestApkMeta() {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RaizelMusicApp/1.0',
  };

  let release: GitHubRelease | null = null;
  let apkAsset: GitHubAsset | undefined;

  try {
    const latestRes = await fetch(LATEST_RELEASE_API, {
      headers,
      next: { revalidate: 300 },
    });
    if (latestRes.ok) {
      const candidate = (await latestRes.json()) as GitHubRelease;
      const found = candidate.assets?.find(
        (a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk')
      );
      if (found) {
        release = candidate;
        apkAsset = found;
      }
    }
  } catch {
    // Fall through to list releases
  }

  if (!apkAsset) {
    try {
      const listRes = await fetch(FALLBACK_RELEASES_API, {
        headers,
        next: { revalidate: 300 },
      });
      if (listRes.ok) {
        const list = (await listRes.json()) as GitHubRelease[];
        if (Array.isArray(list)) {
          for (const rel of list) {
            const found = rel.assets?.find(
              (a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk')
            );
            if (found) {
              release = rel;
              apkAsset = found;
              break;
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  if (!apkAsset?.browser_download_url) {
    return {
      available: false,
      version: null,
      fileName: null,
      sizeBytes: 0,
      downloadUrl: null,
      releaseUrl: RELEASES_PAGE_URL,
      publishedAt: null,
    };
  }

  const versionMatch = release?.name?.match(/v\d+\.\d+\.\d+/i);
  return {
    available: true,
    version: versionMatch ? versionMatch[0] : release?.tag_name || 'Terbaru',
    fileName: apkAsset.name || 'RaizelMusic.apk',
    sizeBytes: apkAsset.size || 0,
    downloadUrl: apkAsset.browser_download_url,
    releaseUrl: release?.html_url || RELEASES_PAGE_URL,
    publishedAt: release?.published_at || null,
  };
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const metaOnly = searchParams.get('meta') === '1';

  const meta = await fetchLatestApkMeta();
  const cacheHeaders = {
    'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
  };

  if (metaOnly) {
    return NextResponse.json(meta, { headers: cacheHeaders });
  }

  if (meta.available && meta.downloadUrl) {
    return NextResponse.redirect(meta.downloadUrl, { status: 302 });
  }

  return NextResponse.redirect(meta.releaseUrl, { status: 302 });
}
