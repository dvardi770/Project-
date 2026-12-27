import { describe, expect, it } from 'vitest';
import { PLAYER_MAX, PLAYER_MIN, isVideoFile, playerScale, playerSize, playerUrl } from './stoneVideo';

const NIVODA_FILE =
  'https://nivoda-inhousemedia.s3.amazonaws.com/inhouse-eyJzb3VyY2UiOiJpbi1ob3VzZSIsInVzZXIiOiJBZG1pbiIsImNlcnRfbnVtYmVyX29yX3N0b2NrX2lkIjoiNjM3NDgwNjQ4IiwidHlwZSI6IjM2MCJ9';

describe("a diamond's own video", () => {
  it('plays files in the page, Nivoda’s own MP4s without a file ending included', () => {
    expect(isVideoFile('https://cdn.example.com/stone.mp4')).toBe(true);
    expect(isVideoFile('https://cdn.example.com/stone.webm?v=2')).toBe(true);
    expect(isVideoFile(NIVODA_FILE)).toBe(true);
    expect(isVideoFile('https://nivoda-inhousemedia.s3.us-east-1.amazonaws.com/inhouse-abc')).toBe(true);
    expect(isVideoFile('https://loupe360.com/diamond/123/video/500/500')).toBe(false);
    expect(isVideoFile('https://mediassests.s3.amazonaws.com/V360/Vision360.html?d=LAA03A-14')).toBe(false);
    expect(isVideoFile('https://nivoda-inhousemedia.s3.amazonaws.com.example.com/x')).toBe(false);
    expect(isVideoFile('not a link')).toBe(false);
  });

  it('sizes loupe360 players to the frame and starts them by themselves', () => {
    expect(playerUrl('https://loupe360.com/diamond/123/video/500/500', 500)).toBe('https://loupe360.com/diamond/123/video/500/500/autoplay');
    expect(playerUrl('https://loupe360.com/diamond/123/video/500/500/autoplay', 640)).toBe('https://loupe360.com/diamond/123/video/640/640/autoplay');
    expect(playerUrl('https://www.loupe360.com/diamond/abc/video/300/300/?x=1', 520)).toBe('https://www.loupe360.com/diamond/abc/video/520/520/autoplay?x=1');
    // Links it does not know are kept as they are.
    expect(playerUrl('https://loupe360.com/diamond/123/still/500/500', 520)).toBe('https://loupe360.com/diamond/123/still/500/500');
    expect(playerUrl('https://v360.in/diamondview.aspx?cid=a&d=b', 520)).toBe('https://v360.in/diamondview.aspx?cid=a&d=b');
    expect(playerUrl('https://example.com/loupe360.com/video/500/500', 520)).toBe('https://example.com/loupe360.com/video/500/500');
  });

  it('draws players 500 to 700 px square and scales them to fit the frame', () => {
    expect(playerSize(358)).toBe(PLAYER_MIN);
    expect(playerScale(358, playerSize(358))).toBeCloseTo(0.716, 3);
    // Wider frames get a player of their own size, in steps of 20 px so small changes do not reload it.
    expect(playerSize(541)).toBe(560);
    expect(playerScale(541, 560)).toBeCloseTo(0.966, 3);
    // loupe360 keeps to 700 px, so a wider frame enlarges it a little.
    expect(playerSize(806)).toBe(PLAYER_MAX);
    expect(playerScale(806, PLAYER_MAX)).toBeCloseTo(1.151, 3);
    expect(playerScale(0, 500)).toBe(1);
  });
});
