import { expect, it, vi } from 'vitest';
import { mapUploadStep } from './map-file.ts';

vi.mock('../table/connection.ts', () => ({ MapReadError: class extends Error {}, uploadMap() {}, libraryFetch() {} }));

it('asks before uploading a raster above 100 MiB and keeps the 160 MiB ceiling', () => {
  const mib = 1024 * 1024;
  for (const name of ['map.png', 'file.JPG', 'table.jpeg', 'map.webp', 'no-extension']) {
    const check = (size: number) => mapUploadStep({ name, size });
    expect(check(100 * mib)).toBe('upload');
    expect(check(100 * mib + 1)).toBe('confirm');
    expect(check(160 * mib)).toBe('confirm');
    expect(check(160 * mib + 1)).toBe('reject');
  }
  for (const name of ['map.dd2vtt', 'map.df2vtt', 'map.UVTT']) {
    expect(mapUploadStep({ name, size: 101 * mib })).toBe('upload');
    expect(mapUploadStep({ name, size: 161 * mib })).toBe('reject');
  }
});
