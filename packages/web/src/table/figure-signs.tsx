import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import type { ReactNode } from 'react';
import { footprint } from '../../../shared/src/table/footprint.ts';
import { defaultGrid, type View } from '../../../shared/src/table/protocol.ts';
import { msg } from './i18n.ts';

/** Under a figure the table waits for: its owner throws own dice or thinks about a question. What has just been thrown
 * stands above. The own figure has the question itself. At the side of the map the sign keeps inside it. */
export function signsUnder({ rolling, self, tokens, grid = defaultGrid }: View, asked?: ReadonlySet<string>): (id: string) => ReactNode {
  const throwing = new Set(rolling?.map(({ id }) => id));
  const sideOf = (id: string) => {
    const token = tokens.find(one => one.id === id), columns = token ? footprint(token).map(({ x }) => x) : [];
    return columns.includes(0) ? 'left' : columns.includes(grid.cols - 1) ? 'right' : undefined;
  };
  return id => {
    const part = id === self ? undefined : throwing.has(id) ? 'rolling' : asked?.has(id) ? 'asked' : undefined;
    return part && <span className="bf-sign" data-part={part} data-id={id} data-side={sideOf(id)}><SystemSymbol id="system:hourglass" size={13} />{part === 'rolling' ? msg('Бросает') : msg('Ждём ответа')}</span>;
  };
}
