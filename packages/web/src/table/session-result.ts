import type { SessionResult } from '@vtt/shared/table/protocol.ts';
import { msg } from './i18n.ts';

function fileBase(hero: string) {
  const name = hero.replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '-').trim();
  return name || msg('Герой');
}

export const heroFileName = (hero: string) => fileBase(hero) + '.dnd.json';
/** Only for the results kept from games that still had an end. */
export const resultFileName = (hero: string) => fileBase(hero) + msg('-итоги.dnd.json');

// One private result, never the whole lobby, campaign or browser storage.
export const downloadResult = (result: SessionResult, fileName: string) => download(result, fileName);
export function download(result: object, fileName: string) {
  // Like the standalone sheet, keep JSON readable even after a Windows-1251 re-save.
  const text = JSON.stringify(result).replace(/[\u0080-\uffff]/g,
    unit => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'));
  const blob = new Blob([text], { type: 'application/json' });
  const link = document.createElement('a');
  link.download = fileName;
  link.href = URL.createObjectURL(blob);
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
}
