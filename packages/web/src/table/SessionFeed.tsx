import { useEffect, useId, useState } from 'react';
import { Dices, History, LockKeyhole, Swords } from 'lucide-react';
import type { Roll } from '@vtt/shared/table/dice.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { msg } from './i18n.ts';
import { Modal } from './Modal.tsx';
import './session-feed.css';

const title = msg('События сеанса');
const limit = 10;
type Entry = {
  key: string; kind: 'roll' | 'turn'; visibility: 'gm' | 'public';
  summary: string; heading: string; detail: string; total?: number;
};
type Feed = {
  campaign: string; scene?: string; turn: string | null; round?: number;
  rollIds: string[]; serial: number; entries: Entry[];
};

function rollEntry(view: View, roll: Roll): Entry {
  const roster = roll.visibility === 'gm' ? view.tokens : view.preview?.tokens;
  const target = roll.targetId && view.locationId === view.activeId && roster?.find(t => t.id === roll.targetId);
  const heading = target ? roll.author + ' → ' + target.name : roll.author;
  const detail = roll.kind === 'physical' ? msg('Физический бросок') : roll.formula.replaceAll('d', msg('к')) +
    (roll.mode === 'advantage' ? msg(' · Преимущество') : roll.mode === 'disadvantage' ? msg(' · Помеха') : '');
  return {
    key: roll.id, kind: 'roll', visibility: roll.visibility, heading, detail, total: roll.total,
    summary: roll.visibility === 'gm' ? msg('Тайный бросок') : roll.total + ' · ' + roll.author + ' · ' + detail,
  };
}

function turnEntry(before: Feed, next: Feed, view: View): Entry | undefined {
  if (!next.scene || before.scene !== next.scene || (before.turn === next.turn && before.round === next.round)) return;
  const key = 'turn-' + next.serial;
  const scene = view.locationName ?? '';
  if (!next.turn && before.turn && !next.round) {
    const heading = msg('Бой завершён');
    return { key, kind: 'turn', visibility: 'public', heading, summary: heading, detail: scene };
  }
  const actor = next.turn && view.tokens.find(t => t.id === next.turn);
  if (!actor || !next.round) return;
  const visible = view.preview?.tokens.find(t => t.id === actor.id && !t.hidden);
  const round = msg`Раунд ${next.round}`;
  const heading = msg`Ходит ${actor.name}`;
  return {
    key, kind: 'turn', visibility: visible?.name === actor.name ? 'public' : 'gm', heading,
    summary: round + ' · ' + (visible ? msg`Ходит ${visible.name}` : msg('Скрытый ход')),
    detail: [!before.turn && msg('Бой начат'), round, scene].filter(Boolean).join(' · '),
  };
}

// Consume only authoritative GM snapshots. A loaded campaign already has a
// turn and saved dice history. They are the baseline, never new session events.
export function updateSessionFeed(before: Feed | undefined, view: View): Feed | undefined {
  if (!view.campaign || !view.preview || view.self) return;
  const campaign = view.campaign.id;
  const scene = !view.paused && !view.curtain && view.activeId === view.locationId ? view.locationId : undefined;
  const turn = scene ? view.turn : null;
  const round = scene ? view.initiative?.round : undefined;
  const rolls = view.rolls ?? [];
  if (before?.campaign === campaign && before.scene === scene && before.turn === turn &&
      before.round === round && before.rollIds[0] === rolls[0]?.id) return before;
  const next: Feed = { campaign, scene, turn, round, rollIds: rolls.map(r => r.id), serial: 0, entries: [] };
  if (before?.campaign !== campaign) return next;

  // The server prepends rolls, truncating public and private lists separately.
  // A deletion or a repeated snapshot must not replay the next older entry.
  const known = new Set(before.rollIds);
  for (const roll of rolls) {
    if (known.has(roll.id) || next.entries.length === limit) break;
    next.entries.push(rollEntry(view, roll));
  }
  next.serial = before.serial + 1;
  const changed = turnEntry(before, next, view);
  if (changed) next.entries.push(changed);
  next.entries = [...next.entries, ...before.entries].slice(0, limit);
  return next;
}

// Keep observing while the footer is temporarily replaced by a movement
// confirmation or ruler. Never persist this list or place it in the TV portal.
export function useSessionFeed(view: View) {
  const [feed, update] = useState(() => updateSessionFeed(undefined, view));
  useEffect(() => { update(previous => updateSessionFeed(previous, view)); }, [view]);
  if (!feed || feed.campaign !== view.campaign?.id || !view.preview || view.self) return null;
  return <SessionFeed key={feed.campaign} entries={feed.entries} />;
}

export function SessionFeed({ entries }: { entries: Entry[] }) {
  const [open, setOpen] = useState(false);
  const description = useId();
  const latest = entries[0];
  const Icon = latest?.visibility === 'gm' ? LockKeyhole : latest?.kind === 'roll' ? Dices : History;
  return <>
    <button type="button" className="session-feed-open" data-testid="session-feed-open"
      aria-label={title} aria-haspopup="dialog" aria-expanded={open} aria-describedby={latest && description}
      title={latest ? title + ' · ' + latest.summary : title} onClick={() => setOpen(true)}>
      <Icon aria-hidden="true" />
      <span id={description} data-testid={latest && 'session-feed-latest'}>{latest?.summary ?? title}</span>
    </button>
    {open && <Modal title={title} close={() => setOpen(false)}>
      <section className="session-feed">
        <p>{entries.length ? msg`До ${limit} последних событий в этом окне. При перезагрузке список очистится.` :
          msg('Здесь появятся смены хода и броски за этим столом.')}</p>
        <ol data-testid="session-feed-list">
          {entries.map(entry => <li key={entry.key} data-testid="session-feed-entry"
            data-kind={entry.kind} data-visibility={entry.visibility}>
            {entry.kind === 'turn' ? <Swords aria-hidden="true" /> : <Dices aria-hidden="true" />}
            <div>
              <strong>{entry.heading}</strong>
              <small>{entry.detail}</small>
              {entry.visibility === 'gm' && <small className="session-feed-private">
                <LockKeyhole aria-hidden="true" />{entry.kind === 'roll' ? msg('Тайно') : msg('Скрыто от игроков')}
              </small>}
            </div>
            {entry.total != null && <strong className="session-feed-total">{entry.total}</strong>}
          </li>)}
        </ol>
      </section>
    </Modal>}
  </>;
}
