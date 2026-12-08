import { modeFromPath, type Mode } from './mode.ts';

const titles: Record<Mode, string> = {
  gm: 'Экран ГМа',
  play: 'Экран игрока',
  display: 'Экран стола',
  home: 'Стол ГМа',
};

/** One PWA with three modes (ТЗ, раздел 9). Real screens start in stage 1. */
export function App() {
  const mode = modeFromPath(location.pathname);
  return (
    <main style={{ fontFamily: 'system-ui', padding: 24, color: '#eee', background: '#111', minHeight: '100vh' }}>
      <h1>{titles[mode]}</h1>
      <p>Каркас. Экраны появятся на этапе 1.</p>
    </main>
  );
}
