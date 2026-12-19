import type { SessionResult } from '../../../shared/src/table/protocol.ts';
import { msg } from './i18n.ts';

export function resultFileName(hero: string) {
  const name = hero.replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '-').trim();
  return (name || msg('Герой')) + msg('-итоги.dnd.json');
}

// One private result, never the whole lobby, campaign or browser storage.
export function downloadResult(result: SessionResult) {
  // Like the standalone sheet, keep JSON readable even after a Windows-1251 re-save.
  const text = JSON.stringify(result).replace(/[\u0080-\uffff]/g,
    unit => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'));
  const blob = new Blob([text], { type: 'application/json' });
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
