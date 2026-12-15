import { describe, expect, it } from 'vitest';
import { embedUrl, parseYouTube, watchUrl, youtubeTrack, type YouTubeTrack } from './youtube.ts';

const id = 'dQw4w9WgXcQ';
const track: YouTubeTrack = { videoId: id, start: 0 };

describe('YouTube links', () => {
  it.each([
    `https://www.youtube.com/watch?v=${id}`,
    `http://youtube.com/watch?v=${id}`,
    `youtube.com/watch?v=${id}`,
    `HTTPS://WWW.YOUTUBE.COM/watch?v=${id}`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://music.youtube.com/watch?v=${id}&list=PLexample&index=7`,
    `https://youtu.be/${id}?si=tracking`,
    `youtu.be/${id}/`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}`,
    `https://youtube.com/live/${id}?feature=share`,
    `https://youtube-nocookie.com/embed/${id}`,
    `https://www.youtube-nocookie.com/embed/${id}/`,
    `  https://youtu.be/${id}  `,
  ])('extracts one video from %s', url => {
    expect(parseYouTube(url)).toEqual(track);
  });

  it.each([
    ['t=123', 123], ['start=123', 123], ['t=123s', 123],
    ['t=1h2m3s', 3723], ['start=2m3s', 123], ['t=2h', 7200],
    ['t=0', 0], ['t=00h00m00s', 0], ['t=2147483647', 2147483647],
    ['t=596523h14m7s', 2147483647],
  ])('parses %s into seconds', (query, start) => {
    expect(parseYouTube(`https://youtu.be/${id}?${query}`)).toEqual({ ...track, start });
  });

  it('accepts fragment time, encoded values and equivalent time parameters', () => {
    expect(parseYouTube(`https://youtu.be/${id}#t=1m2s`)).toEqual({ ...track, start: 62 });
    expect(parseYouTube(`https://youtube.com/watch?v=${id}&t=%31m%32s`)).toEqual({ ...track, start: 62 });
    expect(parseYouTube(`https://youtu.be/${id}?t=62&start=1m2s#t=62s`))
      .toEqual({ ...track, start: 62 });
  });

  it.each([
    '', id, 'https://youtube.com', `https://youtube.com/playlist?list=${id}`,
    `https://youtube.com/watch?list=${id}`, `https://example.com/watch?v=${id}`,
    `https://youtube.com.evil.test/watch?v=${id}`, `https://evilyoutube.com/watch?v=${id}`,
    `https://youtube.com@evil.test/watch?v=${id}`, `https://user@youtube.com/watch?v=${id}`,
    `https://user:pass@youtube.com/watch?v=${id}`, `https://youtube.com:444/watch?v=${id}`,
    `ftp://youtube.com/watch?v=${id}`, `javascript:https://youtube.com/watch?v=${id}`,
    `//youtube.com/watch?v=${id}`, `https:\\youtube.com/watch?v=${id}`,
    `https://youtube.com/a/../watch?v=${id}`, `https://youtube.com/not-watch?v=${id}`,
    `https://youtube.com/watch/extra?v=${id}`, `https://youtu.be/${id}/extra`,
    `https://youtube-nocookie.com/watch?v=${id}`, `https://youtu.be/?v=${id}`,
    `https://youtube.com/watch?v=${id}\n&si=tracking`,
    `https://youtube.com/watch?v=${id.slice(1)}`, `https://youtube.com/watch?v=${id}a`,
    'https://youtube.com/watch?v=abcdefghij!', 'https://youtube.com/watch?v=абвгдежзикл',
    `https://youtube.com/watch?v=${id}&v=${id}`, `https://youtu.be/${id}?v=abcdefghijk`,
    `https://youtu.be/${id}?t=1&t=1`, `https://youtu.be/${id}?start=1&start=1`,
    `https://youtu.be/${id}#t=1&t=1`, `https://youtu.be/${id}?t=1&start=2`,
    `https://youtu.be/${id}?start=2#t=3`, `https://youtu.be/${id}?si=%`,
    `https://youtu.be/${id}?t=%FF`, `https://youtu.be/${id}#t=%G1`,
  ])('rejects unsupported or ambiguous input %s', url => {
    expect(parseYouTube(url)).toBeNull();
  });

  it.each(['', '-1', '1.5', '1e3', 'Infinity', 'NaN', '1:23', '1mfoo', '3s2m', '1h1h',
    '1H', '2147483648', '596523h14m8s', '99999999999999999999999999999999999h', ' 2', '+2', '2\n', '2s\n'])
  ('rejects malformed or overflowing time %s in every supported position', time => {
    for (const suffix of [`?t=${encodeURIComponent(time)}`, `?start=${encodeURIComponent(time)}`,
      `#t=${encodeURIComponent(time)}`]) {
      expect(parseYouTube(`https://youtu.be/${id}${suffix}`)).toBeNull();
    }
  });
});

describe('canonical YouTube URLs and stored values', () => {
  it('discards tracking, playlists and player parameters when rebuilding links', () => {
    const parsed = parseYouTube(`https://music.youtube.com/watch?v=${id}&list=PLexample&si=secret&t=1m2s&controls=0&enablejsapi=1`)!;
    expect(watchUrl(parsed)).toBe(`https://www.youtube.com/watch?v=${id}&t=62s`);
    expect(embedUrl(parsed)).toBe(`https://www.youtube.com/embed/${id}?autoplay=1&loop=1&playlist=${id}&playsinline=1&start=62`);
    expect(parseYouTube(watchUrl(parsed))).toEqual(parsed);
    expect(parseYouTube(embedUrl(parsed))).toEqual(parsed);
  });

  it('omits zero time and keeps visible controls without enabling the JS API', () => {
    expect(watchUrl(track)).toBe(`https://www.youtube.com/watch?v=${id}`);
    expect(embedUrl(track)).toBe(`https://www.youtube.com/embed/${id}?autoplay=1&loop=1&playlist=${id}&playsinline=1`);
    const params = new URL(embedUrl(track)).searchParams;
    expect(params.has('controls')).toBe(false);
    expect(params.has('enablejsapi')).toBe(false);
  });

  it('accepts the full id alphabet and time boundaries in stored values', () => {
    expect(youtubeTrack.safeParse({ videoId: 'aB09_-abcDE', start: 2147483647 }).success).toBe(true);
    expect(youtubeTrack.safeParse(track).success).toBe(true);
  });

  it.each([
    { videoId: `${id}?x=1`, start: 0 }, { videoId: id.slice(1), start: 0 },
    { videoId: `${id}\n`, start: 0 },
    { videoId: id, start: -1 }, { videoId: id, start: 0.5 },
    { videoId: id, start: 2147483648 }, { videoId: id, start: Infinity },
    { videoId: id, start: NaN }, { videoId: id, start: '1' }, { videoId: id },
  ])('rejects invalid stored values and never constructs links from them: %j', value => {
    expect(youtubeTrack.safeParse(value).success).toBe(false);
    expect(() => watchUrl(value as YouTubeTrack)).toThrow();
    expect(() => embedUrl(value as YouTubeTrack)).toThrow();
  });
});
