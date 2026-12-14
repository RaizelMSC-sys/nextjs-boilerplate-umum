import { NextResponse } from 'next/server';
import { getYTMusic } from '@/lib/ytmusicClient';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');

  if (!id) return NextResponse.json({ error: 'Artist ID required' }, { status: 400 });

  try {
    const ytmusic = await getYTMusic();
    const artist = await ytmusic.getArtist(id);
    return NextResponse.json(artist, {
      headers: {
        'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      },
    });
  } catch (error) {
    console.error('Artist error:', error);
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
