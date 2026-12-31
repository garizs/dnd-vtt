import { Popover, ToolButton } from '@garizs/dnd-ui/table/controls';
import type { SignId } from '@garizs/dnd-ui/table/Sign';
import { useState, type ReactNode } from 'react';
import { AboutWindow } from '../table/About.tsx';
import { CampaignsWindow } from '../table/Campaigns.tsx';
import { msg } from '../table/i18n.ts';
import { CheckWindow } from './GmPlayers.tsx';
import type { Part } from './GmTurn.tsx';
import { TableRules } from './TableRules.tsx';
import './gm-table.css';

type Page = 'campaigns' | 'rules' | 'check' | 'about';
const pages: { id: Page; sign: SignId; name: string; about: string }[] = [
  { id: 'campaigns', sign: 'book', name: msg('Кампании и архив'), about: msg('Открыть другую, создать, скачать ZIP, импорт') },
  { id: 'rules', sign: 'grid', name: msg('Правила стола'), about: msg('Диагонали, проверка пути, удары вслед') },
  { id: 'check', sign: 'link', name: msg('Проверка перед игрой'), about: msg('Файлы, место на диске, связь с телефоном') },
  { id: 'about', sign: 'info', name: msg('О программе'), about: msg('Источники и лицензии') },
];

/** «Стол»: everything about the campaign and the program, in the upper left corner of the screen. The saves have a mark of their own beside it.
 * disabled: the table does not answer now. A picture on the television closes only what its window says. */
export function TableMenu({ view, send, disabled, error }: Omit<Part, 'images'> & { error: string }): ReactNode {
  const [open, setOpen] = useState(false), [page, turn] = useState<Page>();
  const part = { view, send, disabled, error, onClose: () => turn(undefined) };
  return <div className="gm-table">
    <ToolButton className="gm-table-open" data-part="table-menu" sign="down" signSize={16} hint={msg('Кампании, правила, проверка перед игрой')} expanded={open} onClick={() => setOpen(!open)}>{msg('Стол')}</ToolButton>
    <Popover open={open} className="gm-menu-list" data-part="table-list" label={msg('Стол')} onClose={() => setOpen(false)}>
      {view.campaign && <p className="gm-menu-now"><b>{view.campaign.name}</b><small>{msg('Кампания на столе')}</small></p>}
      {pages.map(({ id, sign, name, about }) => id === 'campaigns' && !(view.campaign && view.campaigns) ? null
        : <ToolButton key={id} className="gm-menu-row" data-part={'table-' + id} sign={sign} label={name} hint={about} onClick={() => { setOpen(false); turn(id); }}>
          <span>{name}</span></ToolButton>)}
    </Popover>
    {page === 'campaigns' && <CampaignsWindow {...part} />}
    {page === 'rules' && <TableRules {...part} />}
    {page === 'check' && <CheckWindow {...part} />}
    {page === 'about' && <AboutWindow onClose={part.onClose} />}
  </div>;
}
