import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  const iconUrl = new URL('/icons/icon-512.png', request.url);
  return NextResponse.redirect(iconUrl, {
    status: 302,
    headers: {
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
    },
  });
}
