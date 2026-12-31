import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { PageTabs } from '@garizs/dnd-ui/table/Scenes';
import type { SignId } from '@garizs/dnd-ui/table/Sign';
import type { ReactNode } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { SaveMark } from '../gm/SaveMark.tsx';
import { msg } from '../table/i18n.ts';
import { closePrep, openPrep, type PrepAddress } from './address.ts';

type Tab = 'scenes' | 'mobs' | 'bestiary';
const tabs: readonly { id: Tab; name: string; sign: SignId }[] = [
  { id: 'scenes', name: msg('Сцены'), sign: 'map' }, { id: 'mobs', name: msg('Мои мобы'), sign: 'paw' }, { id: 'bestiary', name: msg('Бестиарий'), sign: 'book' },
];
export const tabOf = ({ page }: PrepAddress): Tab => page === 'mobs' || page === 'bestiary' ? page : 'scenes';

/** What every page of the preparation is given: where it is, and the table it lies over. */
export type PrepPart = { at: PrepAddress; view: View; disabled: boolean };

/** The line above every page: the mark of the saves, the tabs, whatever the page adds, and the way back. */
export function PrepTop({ at, view, disabled, children }: PrepPart & { children?: ReactNode }) {
  return <header className="prep-top">
    <SaveMark over view={view} disabled={disabled} />
    <PageTabs label={msg('Подготовка')} tabs={tabs} value={tabOf(at)} onChange={page => openPrep({ page })} />
    {children}
    <ToolButton className="prep-back" data-testid={testId('prep-close')} sign="back" hint={msg('К столу')} hotkey="Esc" onClick={closePrep}>{msg('К столу')}</ToolButton>
  </header>;
}
