import { IconButton } from '@garizs/dnd-ui/Button';
import { Screen } from '@garizs/dnd-ui/Screen';
import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import type { ReactNode } from 'react';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { ru } from './ru.ts';
import './guest-window.css';

/** A window of a hero without a sheet over the fight, the same page as «Кубики и удар вслед». */
export function GuestWindow({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <Screen open label={title} className="guest-window" onClose={close}>
    <header><h2>{title}</h2><IconButton className="ghost" label={ru.close} data-testid={testId('dialog-close')} onClick={close}><SystemSymbol id="system:x" size={22} /></IconButton></header>
    <div className="guest-window-content">{children}</div>
  </Screen>;
}
