import YTMusic from 'ytmusic-api';

const ytmusic = new YTMusic();
let initPromise: Promise<void> | null = null;

export async function getYTMusic(): Promise<YTMusic> {
  if (!initPromise) {
    initPromise = ytmusic
      .initialize()
      .then(() => undefined)
      .catch((err) => {
        initPromise = null;
        throw err;
      });
  }
  await initPromise;
  return ytmusic;
}
