/**
 * A diamond's own video, as the feed gives it, on the diamond's page.
 *
 * Nivoda's `video` links are of three kinds:
 * - its own MP4 files (nivoda-inhousemedia on S3), kept without a file ending;
 * - loupe360 players, `…/video/500/500`, sized by the two numbers ("change the default 500/500 in the
 *   URL to whatever size you prefer", Nivoda's API README) and started by `/autoplay` after them;
 * - other companies' 360° players (v360 pages), whatever size their makers chose.
 * Files play in the page itself, muted, so phones start them. Players are drawn at least
 * PLAYER_MIN px square and scaled down to the frame, so one made for 500 px fits a phone.
 */

/** Nivoda's players are 500 × 500 unless their address asks for another size. */
export const PLAYER_MIN = 500;

const VIDEO_ENDING = /\.(mp4|webm|mov|m4v)(\?|#|$)/i;
const NIVODA_MEDIA = /^nivoda-inhousemedia\.s3([.-][a-z0-9-]+)*\.amazonaws\.com$/i;

const parse = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

/** True when the link ends like a video file (.mp4, .webm, .mov, .m4v). */
export const hasVideoEnding = (url: string): boolean => VIDEO_ENDING.test(url);

/** True when the link is a video file the page can play itself (not another site's player). */
export function isVideoFile(url: string): boolean {
  if (hasVideoEnding(url)) return true;
  const u = parse(url);
  return !!u && NIVODA_MEDIA.test(u.hostname);
}

/** The square size, in px, a player is drawn at in a frame `frame` px wide: never under PLAYER_MIN. */
export function playerSize(frame: number): number {
  return Math.max(PLAYER_MIN, Math.ceil(frame / 20) * 20);
}

/** How much a player drawn at `size` px is scaled to fill a frame `frame` px wide. */
export function playerScale(frame: number, size: number): number {
  return frame > 0 ? Math.min(1, frame / size) : 1;
}

/** The player's address for a `size` px square that starts by itself; other players' links are kept. */
export function playerUrl(url: string, size: number): string {
  const u = parse(url);
  if (!u || !/(^|\.)loupe360\.com$/i.test(u.hostname)) return url;
  const m = u.pathname.match(/^(.*\/video)\/\d+\/\d+(\/autoplay)?\/?$/);
  if (!m) return url;
  u.pathname = `${m[1]}/${size}/${size}/autoplay`;
  return u.toString();
}
