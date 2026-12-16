import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { LargeMapWarning, mapUploadStep } from './MapUpload.tsx';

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

it('offers cancellation and explicit confirmation before a large upload', () => {
  const html = renderToStaticMarkup(<LargeMapWarning close={() => {}} proceed={() => {}} disabled={false} />);
  expect(html).toContain('100 МиБ');
  expect(html).toContain('Отмена');
  expect(html).toContain('Загрузить карту');
});
