import { z } from 'zod';

const videoId = z.string().length(11).regex(/^[A-Za-z0-9_-]{11}$/);
const maxStart = 2_147_483_647;

export const youtubeTrack = z.object({
  videoId,
  start: z.number().int().min(0).max(maxStart),
});

export type YouTubeTrack = z.infer<typeof youtubeTrack>;

const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const embedHosts = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);

function seconds(value: string): number | null {
  if (!value || /\s/.test(value)) return null;
  let result: number;
  if (/^\d+$/.test(value)) {
    result = Number(value);
  } else {
    const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
    if (!units) return null;
    result = Number(units[1] ?? 0) * 3600 + Number(units[2] ?? 0) * 60 + Number(units[3] ?? 0);
  }
  return Number.isInteger(result) && result >= 0 && result <= maxStart ? result : null;
}

/** Parse only a single video's URL. Playlists and tracking never enter stored state. */
export function parseYouTube(text: string): YouTubeTrack | null {
  const input = text.trim();
  // Do not let URL parsing silently normalize controls, backslashes or dot segments.
  if (!input || /[\s\\\u0000-\u001f\u007f]/.test(input)) return null;
  const parts = /^(?:https?:\/\/)?([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(input);
  if (!parts) return null;
  const host = parts[1]!.toLowerCase();
  const path = parts[2]!;
  const query = parts[3] ?? '';
  const fragment = parts[4] ?? '';
  // URLSearchParams otherwise replaces invalid percent escapes instead of rejecting them.
  try {
    decodeURIComponent(query);
    decodeURIComponent(fragment);
  } catch {
    return null;
  }
  const params = new URLSearchParams(query);
  const ids = params.getAll('v');
  if (ids.length > 1) return null;
  let id: string | undefined;
  if (youtubeHosts.has(host)) {
    if (path === '/watch') id = ids[0];
    else id = /^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})\/?$/.exec(path)?.[1];
  } else if (host === 'youtu.be') {
    id = /^\/([A-Za-z0-9_-]{11})\/?$/.exec(path)?.[1];
  } else if (embedHosts.has(host)) {
    id = /^\/embed\/([A-Za-z0-9_-]{11})\/?$/.exec(path)?.[1];
  }
  if (!videoId.safeParse(id).success || (ids.length && ids[0] !== id)) return null;

  const times: number[] = [];
  const hash = new URLSearchParams(fragment);
  for (const [source, key] of [[params, 't'], [params, 'start'], [hash, 't']] as const) {
    const values = source.getAll(key);
    if (values.length > 1) return null;
    if (values.length) {
      const time = seconds(values[0]!);
      if (time === null) return null;
      times.push(time);
    }
  }
  // Conflicting time parameters are ambiguous; equal spellings normalize to one value.
  if (times.some(time => time !== times[0])) return null;
  return { videoId: id!, start: times[0] ?? 0 };
}

export function watchUrl(track: YouTubeTrack): string {
  const value = youtubeTrack.parse(track);
  return `https://www.youtube.com/watch?v=${value.videoId}${value.start ? `&t=${value.start}s` : ''}`;
}

export function embedUrl(track: YouTubeTrack): string {
  const value = youtubeTrack.parse(track);
  // https://developers.google.com/youtube/player_parameters: single-video loop needs playlist=ID.
  // Standard visible controls and the disabled JS API are the YouTube defaults.
  return `https://www.youtube.com/embed/${value.videoId}?autoplay=1&loop=1&playlist=${value.videoId}&playsinline=1${value.start ? `&start=${value.start}` : ''}`;
}
