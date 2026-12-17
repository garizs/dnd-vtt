import type { SessionResult } from '@vtt/shared/table/protocol.ts';
import { msg } from './i18n.ts';

export function resultFileName(hero: string) {
  const name = hero.replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '-').trim();
  return (name || msg('Герой')) + msg('-итоги.dnd.json');
}

// One private result, never the whole lobby, campaign or browser storage.
export function downloadResult(result: SessionResult) {
  const blob = new Blob([JSON.stringify(result)], { type: 'application/json' });
  const link = document.createElement('a');
  link.download = resultFileName(result.name);
  link.href = URL.createObjectURL(blob);
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
}
