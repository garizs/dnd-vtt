import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import type { Character } from '@sheet/rules/character';
import { useStore, useCurrent, installTableSession } from '@sheet/state/store';
import { TableProvider, type TableCombatProps, type TableInvitationProps } from '@sheet/table/bridge';
import { heroProfile as deriveProfile } from '@sheet/table/profile';
import { projectResources } from '@sheet/table/resources';
import { heroProfile } from '../src/table/profile.ts';
import { actionsOf } from '../src/table/actions.ts';
import { colors, type View } from '../src/table/protocol.ts';
import { useTable, type Send } from '../web/table/connection.ts';
import { TableMap } from './TableMap.tsx';
import { Spell } from './Spell.tsx';
import { Rolls } from './Rolls.tsx';
import { Abilities } from './Abilities.tsx';
import './session.css';

const invite = new URLSearchParams(location.search).get('code')?.match(/^\d{4}$/)?.[0] ?? '';
const resumeKey = 'sheet.connected.v1';
function remembered() {
  try { return localStorage.getItem(resumeKey) ?? ''; } catch { return ''; }
}
function remember(id: string) {
  try {
    if (id) localStorage.setItem(resumeKey, id);
    else localStorage.removeItem(resumeKey);
  } catch { /* A blocked browser store still permits this game. */ }
}
type Session = {
  view?: View; send: Send; images: Map<string, string>; disabled: boolean;
  error: string; ready: boolean; bound: boolean; active: boolean; busy: boolean;
  connect: () => void; leave: (save: boolean) => void;
};
const Context = createContext<Session | null>(null);
export const useSession = () => useContext(Context)!;

function Invitation({ enter, inCombat }: TableInvitationProps) {
  const { bound, view, disabled } = useSession();
  const [entered, setEntered] = useState(false);
  useEffect(() => { setEntered(false); }, [view?.locationId, !!view?.initiative, bound]);
  if (inCombat || !bound || !view?.initiative || entered || disabled) return null;
  return <div className="session-banner">
    <span><b>Начался бой</b><small>{view.locationName} · раунд {view.initiative?.round}</small></span>
    <button className="primary" data-testid="sheet-enter" onClick={() => { setEntered(true); enter(); }}>Вступить в бой</button>
  </div>;
}

function Join({ c, sheet }: TableCombatProps) {
  const { active, connect, ready, busy, error, send, view, leave } = useSession();
  const [code, setCode] = useState(invite);
  const [color, setColor] = useState<(typeof colors)[number]>(colors[0]);
  const [submit, setSubmit] = useState(false);
  const derived = useMemo(() => {
    try {
      const profile = heroProfile.safeParse(deriveProfile(c, sheet));
      if (profile.success) return { profile: profile.data };
      return { problem: 'Проверьте характеристики и ресурсы перед подключением.' };
    } catch (err) { return { problem: (err as Error).message }; }
  }, [c, sheet]);
  const { profile } = derived;
  useEffect(() => {
    if (!submit || !ready || !profile || view || busy) return;
    setSubmit(false);
    send({
      type: 'join', code, name: profile.name, speed: profile.speed, profile, color,
      portrait: c.portrait && /^data:image\/jpeg;base64,\/9j\//.test(c.portrait) && c.portrait.length <= 160000
        ? c.portrait : null,
    });
  }, [submit, ready, profile, view, busy, send, color, code, c.portrait]);
  if (view?.paused) return <div className="session-card" role="status">
    <b>Вы за столом</b>
    <p>{error} Подключение сохранено.</p>
    <button onClick={() => leave(false)}>Отключиться</button>
  </div>;
  if (view) return <div className="session-card">
    <b>Это место связано с другим героем</b>
    <p>Выберите в списке героя, с которым подключались к этому столу.</p>
    <button onClick={() => leave(false)}>Отключиться</button>
  </div>;
  return <details className="session-card" open={!!invite || active || undefined}>
    <summary>Подключиться к столу</summary>
    <p>Подключитесь к Wi-Fi мастера. На его ПК попадут боевые параметры только этого героя. Заметки и другие герои останутся на телефоне.</p>
    {profile && <div className="session-profile"><strong>{profile.name}</strong>
      <span>HP {profile.hp.current}/{profile.hp.max}{profile.hp.temp > 0 ? ' +' + profile.hp.temp : ''}</span><span>КД {profile.ac}</span>
      <span>Инициатива {profile.initiative >= 0 ? '+' : ''}{profile.initiative}</span>
      <span>{profile.speed} фт</span></div>}
    <div className="session-colors" role="group" aria-label="Цвет миниатюры">
      {colors.map((value, i) => <button key={value} type="button" aria-label={'Цвет ' + (i + 1)}
        aria-pressed={color === value} style={{ background: value }} onClick={() => setColor(value)}>
        {color === value ? '✓' : ''}</button>)}
    </div>
    <label>Код с экрана стола
      <input type="text" inputMode="numeric" data-testid="sheet-code" autoComplete="off" maxLength={4} value={code}
        placeholder="0000" onChange={event => setCode(event.target.value.replace(/\D/g, ''))} />
    </label>
    <button className="primary" data-testid="sheet-join" disabled={!profile || code.length !== 4 || busy || submit}
      onClick={() => { setSubmit(true); connect(); }}>{submit ? 'Подключаемся…' : 'Подключиться'}</button>
    {active && !ready && <button onClick={() => { setSubmit(false); leave(false); }}>Отмена</button>}
    {(derived.problem || error) && <p role="alert">{derived.problem || error}</p>}
  </details>;
}

function Combat(props: TableCombatProps) {
  const session = useSession();
  const { view, bound, error, disabled, leave } = session;
  const [confirm, setConfirm] = useState(false);
  if (!bound || !view) return <Join {...props} />;
  return <section className="session-card" data-testid="sheet-connected">
    <div className="session-heading"><b>{view.locationName ?? 'За столом'}</b>
      <button className="small" data-testid="sheet-disconnect" onClick={() => setConfirm(!confirm)}>Отключиться</button>
    </div>
    {confirm && <div>
      <p>Сохранить подтверждённые ресурсы в этом листе? Позиция и ход останутся на ПК мастера.</p>
      <button className="primary" disabled={disabled} onClick={() => leave(true)}>Сохранить и выйти</button>
      <button onClick={() => leave(false)}>Выйти, оставив прежний лист</button>
      <button onClick={() => setConfirm(false)}>Отмена</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    {!view.paused && view.self && <TableMap {...session} view={view} error="" />}
  </section>;
}

function Turn({ sheet, c }: TableCombatProps) {
  const { view, disabled, send } = useSession();
  const token = view?.tokens.find(t => t.id === view.self);
  if (!view?.initiative || !token) return null;
  const actions = actionsOf(token);
  const mine = view.turn === token.id;
  const extra = c.turn?.extraActions ?? 0;
  const action = extra > 0 ? null : actions.action;
  const buttons = [
    ['action', 'Действие', action], ['bonus', 'Бонус', actions.bonus],
    ['reaction', 'Реакция', actions.reaction], ['dash', 'Рывок', action],
    ['disengage', 'Отход', action], [actions.prone ? 'stand' : 'prone', actions.prone ? 'Встать' : 'Лечь', false],
  ] as const;
  return <><div className="session-turn">{buttons.map(([kind, label, used]) => <button key={kind}
    disabled={disabled || token.defeated || !!used || view.pendingMove?.id === token.id || (!mine && kind !== 'reaction')}
    onClick={() => send({ type: 'action', id: token.id, revision: actions.revision,
      initiativeRevision: view.initiative!.revision, change: { kind } })}>
    {label}{used && (kind === 'action' || kind === 'bonus' || kind === 'reaction' || used === kind) ? ' ✓' : ''}
  </button>)}</div>
    {mine && <div role="status" className="tip" data-testid="sheet-turn-acts">
      {[
        c.turn?.attacks ? 'Атаки ' + c.turn.attacks + ' из ' + sheet.attacksPerAction : '',
        c.turn?.pool ? c.turn.pool.label + ' · осталось ' + c.turn.pool.left : '',
        extra ? 'Доп. действий ' + extra : '',
      ].filter(Boolean).join(' · ')}
    </div>}
  </>;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const selected = useCurrent();
  const [resume, setResume] = useState(remembered);
  const [active, enable] = useState(!!resume);
  const [seat, setSeat] = useState(resume);
  const { view, send, images, busy, error, status } = useTable(active, seat);
  const [last, setLast] = useState<View>();
  const ready = status === 'ready' || status === 'guest';
  const confirmed = view?.sheet ? view : last;
  const hero = confirmed?.sheet?.characterId ?? resume;
  const local = useStore(s => s.chars[hero]);
  const bound = !!active && !!local && local.id === selected?.id && !!confirmed?.sheet;
  const me = confirmed?.tokens.find(t => t.id === confirmed.self);
  useEffect(() => {
    if (!active) return;
    if (view?.sheet) {
      setLast(view);
      setResume(view.sheet.characterId);
      remember(view.sheet.characterId);
    } else if (status === 'guest' && resume) {
      setLast(undefined);
      setResume('');
      remember('');
    }
  }, [view, status, resume, active]);
  const projection = useMemo(() => {
    if (local && confirmed?.sheet && confirmed.self && me) {
      try {
        return { current: projectResources(local, {
          ...confirmed.sheet, self: confirmed.self, turn: confirmed.turn, inCombat: !!confirmed.initiative, token: me,
        }) };
      } catch (e) { return { conflict: (e as Error).message }; }
    }
    return {};
  }, [local, confirmed, me]);
  const disabled = !ready || busy || !view?.sheet || !!projection.conflict;
  const warning = projection.conflict ?? (view?.fogged ? 'Миниатюра в тумане. Мастер откроет вашу позицию на карте.' :
    view?.paused ? 'Мастер приостановил показ стола.' :
    active && status === 'offline' ? 'Нет связи. Подтверждённые данные доступны для чтения.' : error);
  const { current } = projection;
  useLayoutEffect(() => {
    if (!active || !local) return;
    return installTableSession({
      id: local.id,
      read: () => {
        if (disabled || !current) throw Error(warning || 'Дождитесь ответа стола.');
        return current;
      },
      change: (before, after) => {
        if (disabled || !me || !view) throw Error('Дождитесь ответа стола.');
        changeResource(before, after, view, send);
      },
    });
  }, [active, local, me, current, disabled, view, send, warning]);
  function leave(save: boolean) {
    if (save && current && local && !disabled) {
      const next = { ...current, updatedAt: Date.now() };
      delete next.turn;
      useStore.setState(s => ({ chars: { ...s.chars, [local.id]: next } }));
    }
    remember('');
    enable(false);
    setLast(undefined);
    setResume('');
  }
  return <Context.Provider value={{ view, disabled, images, ready, busy, active, bound, error: warning, send,
    connect: () => { setSeat(selected?.id ?? ''); enable(true); }, leave }}>
    {active && hero && selected?.id === hero && <Rolls key={hero} />}
    {active && hero && selected?.id === hero && <Abilities key={'acts-' + hero} />}
    <TableProvider value={{
      Combat, Invitation,
      ...(bound ? { Turn, Spell, project: (c: Character) => current?.id === c.id ? current : c } : {}),
    }}>{children}</TableProvider>
  </Context.Provider>;
}

function changeResource(before: Character, after: Character, view: View, send: Send) {
  const token = view.tokens.find(t => t.id === view.self)!;
  const id = token.id;
  const revision = view.sheet!.revision;
  // A rest or a compound ability must never be reduced to its first changed field.
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const diff = (Object.keys({ ...before, ...after }) as (keyof Character)[]).filter(k => !same(before[k], after[k]));
  if (!diff.length) return;
  const only = (...keys: (keyof Character)[]) => diff.every(k => keys.includes(k));
  const atZero = after.hp.current === 0;
  if ((diff.includes('hp') || diff.includes('deathSaves')) && after.hp.maxOverride === before.hp.maxOverride
      && only('hp', 'deathSaves', 'concentration', 'concentrationSlot', 'toggles')
      && (atZero ? !after.concentration && !after.toggles.rage &&
        same({ ...before.toggles, rage: false }, { ...after.toggles, rage: false })
        : only('hp', 'deathSaves') && (!diff.includes('deathSaves') || before.hp.current === 0))) {
    return send({ type: 'health', id, revision: token.healthRevision ?? 0,
      deathSaves: atZero ? after.deathSaves : undefined,
      change: { kind: 'set', max: token.health!.max, current: after.hp.current, temp: after.hp.temp } });
  }
  if (only('concentration', 'concentrationSlot') && before.concentration && !after.concentration) {
    return send({ type: 'adjust', id, revision, change: { kind: 'endConcentration' } });
  }
  if (only('toggles') && before.toggles.rage && same({ ...before.toggles, rage: false }, after.toggles)) {
    return send({ type: 'adjust', id, revision, change: { kind: 'endRage' } });
  }
  if (only('slotsUsed') && after.slotsUsed.length === before.slotsUsed.length) {
    const levels = after.slotsUsed.flatMap((v, i) => v !== before.slotsUsed[i] ? [i] : []);
    if (levels.length === 1) {
      const i = levels[0]!;
      const delta = after.slotsUsed[i]! - before.slotsUsed[i]!;
      if (Math.abs(delta) === 1) return send({ type: 'slots', id, revision: token.slots!.revision,
        change: { kind: delta > 0 ? 'spend' : 'restore', level: i + 1 } });
    }
  }
  if (only('pactUsed')) {
    const delta = after.pactUsed - before.pactUsed;
    if (delta === 1 || delta === -1) return send({ type: 'adjust', id, revision, change: { kind: 'pact', delta } });
  }
  if (only('used')) {
    const changed = Object.keys({ ...before.used, ...after.used }).filter(k => before.used[k] !== after.used[k]);
    if (changed.length === 1) {
      const resource = changed[0]!;
      const delta = (after.used[resource] ?? 0) - (before.used[resource] ?? 0);
      if (delta === 1 || delta === -1) return send({ type: 'adjust', id, revision, change: { kind: 'counter', resource, delta } });
    }
  }
  throw Error('Для этой правки сначала сохраните итоги и выйдите из сессии.');
}
