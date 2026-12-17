import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { defaultGrid } from '@vtt/shared/table/protocol.ts';
import { Calibration, type CalibrationSource } from './Calibration.tsx';

function render(source: Partial<CalibrationSource>) {
  return renderToStaticMarkup(<Calibration source={{
    name: 'Двор.png', width: 1138, height: 862, preview: 'test.png', ...source,
  }} disabled={false} close={() => {}} save={() => {}} />);
}

const saved = { ...defaultGrid, cols: 80, rows: 60, offsetX: 7, offsetY: 11, cellPx: 14, printedFeet: 10 };

it('shows printed pixels, the game step and the complete 5 ft field before saving, even when hidden', () => {
  const html = render({ initial: { ...saved, opacity: 0 } });
  expect(html).toContain('Поле 80 × 60');
  expect(html).toContain('2 × 2 по 5 фт · 14 пкс');
  expect(html).toMatch(/data-testid="calibration-cell"[^>]+value="28"/);
  expect(html).toMatch(/data-testid="calibration-scale-10"[^>]+aria-pressed="true"/);
  expect(html).toMatch(/data-testid="calibration-lines"[^>]+opacity="0"/);
  expect(html).toContain('M7 11v840M21 11v840');
});

it('allows adjustment of saved and newly detected artwork without losing the original scale', () => {
  const html = render({ width: 1600, height: 900, initial: defaultGrid });
  expect(html).toContain('Поле 16 × 9');
  expect(html).toMatch(/data-testid="calibration-scale-5"[^>]+aria-pressed="true"/);
  for (const id of ['tool-1', 'tool-3', 'tool-shift', 'tool-stretch', 'near', 'far', 'overview']) {
    expect(html).toContain('data-testid="calibration-' + id + '"');
  }
  const custom = render({ initial: { ...saved, printedFeet: 7.5 } });
  expect(custom).toMatch(/data-testid="calibration-feet"[^>]+value="7.5"/);
  expect(custom).toMatch(/data-testid="calibration-cell"[^>]+value="21"/);
});

it('locks UVTT dimensions while still allowing line styling and the far edge view', () => {
  const html = render({ uvtt: true, initial: defaultGrid, width: 1600, height: 900 });
  expect(html).toContain('Сетка из Universal VTT');
  expect(html).toContain('Игровой шаг 5 фт · 100 пкс');
  expect(html).not.toContain('calibration-scale-10');
  expect(html).not.toContain('calibration-tool-');
  expect(html).toContain('calibration-visible');
  expect(html).toContain('calibration-far');
});

it('identifies an oversized game field before allowing any save', () => {
  const html = render({ width: 2814, initial: saved, height: 862 });
  // 2814 - 7 offset leaves fewer than 201 complete columns.
  expect(html).toContain('Поле 200 × 60');
  const over = render({ width: 2821, initial: saved });
  expect(over).toContain('Поле 201 × 60 превышает предел 200 × 200');
  expect(over).toContain('Уменьшите игровую область');
  expect(over).toMatch(/data-testid="calibration-save"[^>]*disabled/);
});
