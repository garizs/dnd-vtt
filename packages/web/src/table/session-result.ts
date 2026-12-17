import type { SessionResult } from '@vtt/shared/table/protocol.ts';
import { msg } from './i18n.ts';

// One private result, never the whole lobby, campaign or browser storage.
export function downloadResult(result: SessionResult) {
  const blob = new Blob([JSON.stringify(result)], { type: 'application/json' });
  const link = document.createElement('a');
  const name = result.name.replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '-').trim();
  link.download = (name || msg('Герой')) + msg('-итоги.dnd.json');
  link.href = URL.createObjectURL(blob);
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
}
