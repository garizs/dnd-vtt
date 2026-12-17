import { msg } from './i18n.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { coord, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Enemy } from '@vtt/shared/table/reveal.ts';
import './enemy-card.css';

type Props = { token: Token; images: Map<string, string> };
const statuses = { whole: msg('Цел'), wounded: msg('Ранен'), defeated: msg('Повержен') };
const speeds = { walk: msg('Ходьба'), fly: msg('Полёт'), swim: msg('Плавание'), climb: msg('Лазание'), burrow: msg('Копание') };

function Life({ hp }: { hp: NonNullable<Enemy['hp']> }) {
  return <span className="enemy-life" data-testid="enemy-hp" data-mode={hp.mode}>
    {hp.mode === 'bar' ? <span className="enemy-bar" role="meter" aria-label={msg("Запас здоровья")}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={hp.percent}
      aria-valuetext={msg('Около ') + hp.percent + msg(' процентов')}>
      <span style={{ width: hp.percent + '%' }} />
    </span> : hp.mode === 'exact' ? msg`Хиты ${hp.current}/${hp.max}` : statuses[hp.value]}
  </span>;
}

// Never fall back to combat data from the GM's token, even for the TV preview.
function Identity({ token, images }: Props) {
  const portrait = token.portrait && images.get(token.portrait);
  const hp = token.enemy?.hp;
  return <div className="enemy-identity">
    <span className="enemy-face" style={{ color: token.color }} aria-hidden="true">
      {portrait ? <img alt="" src={portrait} /> : token.name[0]?.toUpperCase()}
    </span>
    <div className="enemy-name">
      <strong>{token.name}</strong>
      <span>{coord(token)}{token.defeated && hp?.mode !== 'status' && msg(' · Повержен')}</span>
    </div>
    {hp && <Life hp={hp} />}
  </div>;
}

function hasFacts(enemy?: Enemy): enemy is Enemy {
  return !!enemy && !!(enemy.conditions || enemy.ac != null || enemy.speeds ||
    enemy.defenses || enemy.attacks?.length || enemy.features);
}

function Facts({ enemy, frame }: { enemy: Enemy; frame?: number }) {
  const pane = useRef<HTMLDivElement>(null);
  // The TV has no operator. Page long descriptions two lines at a time.
  const text = frame == null ? '' : JSON.stringify(enemy);
  useLayoutEffect(() => {
    const el = pane.current;
    if (frame == null || !el) return;
    const height = el.getBoundingClientRect().height;
    const pages = Math.ceil((el.scrollHeight - 1) / height);
    el.scrollTop = pages > 1 ? (frame % pages) * height : 0;
  }, [text, frame]);
  const movement = enemy.speeds;
  return <div className="enemy-facts" ref={pane}>
    {enemy.conditions && <span data-testid="enemy-conditions"><strong>{msg('Состояния')}</strong> {enemy.conditions}</span>}
    {enemy.ac != null && <span data-testid="enemy-ac"><strong>{msg('КД')}</strong> {enemy.ac}</span>}
    {movement && <span data-testid="enemy-speeds"><strong>{msg('Скорости')}</strong> {
      (Object.keys(speeds) as (keyof typeof speeds)[]).filter(k => movement[k] != null)
        .map(k => speeds[k] + ' ' + movement[k] + msg(' фт')).join(', ')
    }</span>}
    {enemy.defenses && <span data-testid="enemy-defenses"><strong>{msg('Защита')}</strong> {enemy.defenses}</span>}
    {!!enemy.attacks?.length && <span data-testid="enemy-attacks"><strong>{msg('Атаки')}</strong> {
      enemy.attacks.map(a => a.name + ' ' + (a.hit < 0 ? '−' : '+') + Math.abs(a.hit)
        + (a.reach == null ? '' : ', ' + a.reach + msg(' фт')) + (a.damage ? msg(', урон ') + a.damage.replace(/d/gi, msg('к')) : '')).join(' · ')
    }</span>}
    {enemy.features && <span data-testid="enemy-features"><strong>{msg('Особенности')}</strong> {enemy.features}</span>}
  </div>;
}

export function EnemyCard({ token, images, close }: Props & { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const outside = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className="enemy-modal" data-testid="enemy-card" data-enemy-id={token.id}
    aria-label={msg('Карточка · ') + token.name} onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}
    onPointerDown={e => { e.stopPropagation(); outside.current = e.currentTarget === e.target; }}
    onPointerUp={e => e.stopPropagation()} onClick={e => {
      e.stopPropagation();
      if (outside.current && e.currentTarget === e.target) close();
    }}>
    <div className="enemy-heading">
      <Identity token={token} images={images} />
      <button type="button" className="icon" data-testid="enemy-close" aria-label={msg("Закрыть карточку")} onClick={close}>
        <X />
      </button>
    </div>
    {hasFacts(token.enemy) ? <Facts enemy={token.enemy} />
      : <div className="enemy-empty">{msg('Другие свойства пока не раскрыты.')}</div>}
  </dialog>;
}

export function EnemyStrip({ view, images }: { view: View; images: Map<string, string> }) {
  const [tick, setTick] = useState(0);
  const order = view.initiative?.order ?? [];
  const start = view.turn ? order.indexOf(view.turn) : -1;
  const roster = new Map(view.tokens.filter(t => t.kind === 'mob' && !t.hidden).map(t => [t.id, t]));
  const active = view.turn ? roster.get(view.turn) : undefined;
  if (active) roster.delete(active.id);
  // Rotate the public queue around the current turn. Visible reinforcements
  // outside initiative follow the queue, with defeated figures last.
  const others: Token[] = [];
  for (let i = 1; i <= order.length; i++) {
    const token = roster.get(order[(start + i) % order.length]!);
    if (!token) continue;
    others.push(token);
    roster.delete(token.id);
  }
  others.push(...roster.values());
  others.sort((a, b) => Number(!!a.defeated) - Number(!!b.defeated));
  const slots = (view.invite ? 3 : 4) - (active ? 1 : 0);
  const pages = Math.max(1, Math.ceil(others.length / slots));
  const expanded = hasFacts(active?.enemy) || others.some(t => hasFacts(t.enemy));
  useEffect(() => {
    if (pages === 1 && !expanded) return;
    const timer = window.setInterval(() => setTick(n => n + 1), 6000);
    return () => window.clearInterval(timer);
  }, [pages, expanded]);
  if (!active && !others.length) return null;
  // Two frames per group. Continue the text on the next pass instead of
  // repeatedly showing only the first two frames of a long description.
  const index = Math.floor(tick / 2) % pages;
  const frame = Math.floor(tick / (2 * pages)) * 2 + tick % 2;
  const group = others.slice(index * slots, (index + 1) * slots);
  if (active) group.unshift(active);
  return <section className="enemy-strip" data-testid="enemy-strip" data-expanded={expanded} aria-label={msg("Существа на карте")}>
    {group.map(token => <article key={token.id} data-testid="enemy-tv" data-enemy-id={token.id}
      aria-current={token === active ? 'step' : undefined} className="enemy-tv">
      <Identity token={token} images={images} />
      {hasFacts(token.enemy) && <Facts enemy={token.enemy} frame={token === active ? tick : frame} />}
    </article>)}
    {pages > 1 && <button type="button" aria-label={msg("Следующие существа")} className="enemy-next"
      onClick={() => setTick(n => n + 2)}>{index + 1}/{pages}<ChevronRight /></button>}
  </section>;
}
