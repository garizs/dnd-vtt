import type { Ability } from '@garizs/dnd-core/mechanic';
import { buildMob, type MobRecipe } from '@garizs/dnd-core/mob';
import { actKits, addKit, addSpell, casterOf, copyAct, dropAct, dropWay, editAct, setCaster, setSlots, setStrikes, tryAct } from '@garizs/dnd-core/mob-acts';
import { SelectField } from '@garizs/dnd-ui/Fields';
import { Pick, Stepper, ToolButton } from '@garizs/dnd-ui/table/controls';
import { ActComposer, ActTray, TrialRoll, type ActChange } from '@garizs/dnd-ui/table/MobBuilder';
import { useMemo, useRef, useState, type ComponentProps } from 'react';
import type { OwnMobItem } from '@vtt/shared/table/library.ts';
import { msg } from '../table/i18n.ts';
import { abilityNames } from '../table/mechanic-row.ts';
import { abilityList, actArts, draftOf, editOf, face, statusList, termsFor, trayOf } from './act-draft.ts';
import type { MobEdit } from './MobBody.tsx';
import { SpellPicker } from './SpellPicker.tsx';

/** The act each mob was left on: the way back from the trial or from the scene leads to the same one. */
const left = new Map<string, string>();
const spellKit = 'spell', spellArt = 'spell:magic-missile';
/** Past this many dice the row says nothing any more, the sum does. */
const mostDice = 60;
type Rolled = NonNullable<ComponentProps<typeof TrialRoll>['result']>;

/** «Каждый удар по порядку»: which strikes one action gives. A creature of the book may have several such sets. */
function Ways({ recipe, way, onWay, onChange }: { recipe: MobRecipe; way: number; onWay(way: number): void; onChange(change: (recipe: MobRecipe) => MobRecipe, key?: string): void }) {
  const ways = recipe.multi ?? [], nameOf = (id: string) => recipe.acts.find(({ act }) => act.id === id)?.act.name.trim() || msg('Без имени');
  if (!ways.length) return null;
  const set = ways[way];
  return <div className="prep-ways" role="group" aria-label={msg('Мультиатака')} data-part="ways">
    <b>{msg('Мультиатака')}</b>
    <span className="prep-ways-list">{ways.map((strikes, i) => <Pick key={i} data-id={String(i)} on={i === way} hint={strikes.map(({ id, n }) => `${nameOf(id)} × ${n}`).join(', ')} onClick={() => onWay(i)}>{i + 1}</Pick>)}
      <ToolButton data-part="way-add" sign="plus" signSize={18} hint={msg('Ещё один набор ударов')} pressed={way === ways.length} onClick={() => onWay(ways.length)} /></span>
    {set ? <span className="prep-ways-set">{set.map(({ id, n }) => <span key={id} data-id={id}><small>{nameOf(id)}</small>
      <Stepper label={msg`${nameOf(id)}, ударов`} value={n} min={0} max={99} show={'×' + n} onChange={next => onChange(now => setStrikes(now, way, id, next), 'strikes:' + id)} /></span>)}
      <ToolButton data-part="way-drop" sign="trash" signSize={16} hint={msg('Убрать этот набор')} onClick={() => { onChange(now => dropWay(now, way)); onWay(0); }} /></span>
      : <span className="prep-ways-none">{msg('Нажмите ×0 под действием: оно войдёт в новый набор')}</span>}
  </div>;
}

/** What the spells of the mob are counted from, and its slots. */
function Magic({ recipe, onChange }: { recipe: MobRecipe; onChange(change: (recipe: MobRecipe) => MobRecipe, key?: string): void }) {
  const spells = recipe.acts.filter(({ act }) => act.spell);
  if (!spells.length && !recipe.slots) return null;
  const used = new Set(spells.flatMap(({ act }) => act.cost.flatMap(cost => 'slot' in cost ? [cost.slot] : [])));
  const circles = Array.from({ length: 9 }, (_, i) => i + 1).filter(circle => used.has(circle) || recipe.slots?.[circle - 1]);
  return <div className="prep-magic" role="group" aria-label={msg('Заклинания')} data-part="magic">
    <b>{msg('Заклинания')}</b>
    <SelectField className="tb-choice" data-part="caster" aria-label={msg('Заклинательная характеристика')} data-hint={msg('Заклинательная характеристика')} value={casterOf(recipe)} onValueChange={id => onChange(now => setCaster(now, id as Ability))}>
      {abilityList.map(({ id }) => <option key={id} value={id}>{abilityNames[id]}</option>)}</SelectField>
    {circles.map(circle => { const count = recipe.slots?.[circle - 1] ?? 0; return <span key={circle} className="prep-slots" data-id={String(circle)}><small>{msg`${circle} круг`}</small>
      <Stepper label={msg`Ячейки, ${circle} круг`} value={count} min={0} max={99} show={'×' + count} onChange={n => onChange(now => setSlots(now, circle, n), 'slots:' + circle)} /></span>; })}
  </div>;
}

/** The acts of the GM's own mob: the middle place of the editor. Core changes them, here is only which one is open. */
export function MobActs({ mob, onEdit }: { mob: OwnMobItem; onEdit: MobEdit }) {
  const { id: owner, recipe } = mob, [picked, setPicked] = useState(left.get(owner)), [way, setWay] = useState(0), [spells, setSpells] = useState(false);
  const chosen = recipe.acts.find(({ act }) => act.id === picked)?.act.id ?? recipe.acts[0]?.act.id ?? null;
  const draft = useMemo(() => chosen === null ? null : draftOf(recipe, chosen), [recipe, chosen]), tray = useMemo(() => trayOf(recipe), [recipe]);
  const pick = (id: string) => { left.set(owner, id); setPicked(id); };
  // A spellcaster fills the place with acts alone: the one picked must not stay below the edge.
  const place = useRef<HTMLElement>(null);
  function show() {
    const node = place.current, act = node?.querySelector('[data-part=composer]');
    if (node && act && act.getBoundingClientRect().top > node.getBoundingClientRect().bottom - 160) act.scrollIntoView({ block: 'start' });
  }
  const change = (next: (recipe: MobRecipe) => MobRecipe, key?: string) => onEdit(now => ({ ...now, recipe: next(now.recipe) }), key);
  /** The new act gets its id here, once: the edit itself may be counted over again. */
  const grow = (next: (recipe: MobRecipe) => { recipe: MobRecipe; id: string } | undefined) => {
    const made = next(recipe);
    if (!made) return;
    change(() => made.recipe);
    pick(made.id);
  };
  // A roll belongs to the very act it was made with.
  const act = chosen === null ? undefined : buildMob(recipe, { id: owner, name: '' }).acts.find(({ id }) => id === chosen), sign = JSON.stringify(act?.outcome) + JSON.stringify(act?.check);
  const [rolled, setRolled] = useState<{ sign: string; act: string; result: Rolled }>(), count = useRef(0);
  const result = rolled?.act === chosen && rolled?.sign === sign ? rolled.result : undefined;
  // Nothing of a pure boon is thrown, so there is nothing to try.
  const trial = act && tryAct(act, () => 1), thrown = !!trial && !!(trial.d20 || trial.dice.length || trial.sums.length);
  function roll() {
    if (!act || chosen === null) return;
    const { d20, dice, sums, total } = tryAct(act, face);
    setRolled({ sign, act: chosen, result: { id: String(++count.current), ...(d20 && { d20: [d20] }), ...(total !== undefined && { total }), dice: dice.length > mostDice ? [] : dice, sums } });
  }
  const multi = Object.fromEntries((recipe.multi?.[way] ?? []).map(({ id, n }) => [id, n]));
  const edited = (id: string, press: ActChange) => {
    const now = draftOf(recipe, id);
    // Letters of a name and one number that grows are one step back.
    if (now) change(value => editAct(value, id, editOf(press, now)), 'act:' + id + ':' + Object.keys(press).join());
  };
  return <section ref={place} className="prep-mob-acts" data-part="acts" aria-label={msg('Действия')}>
    <ActTray acts={tray} chosen={chosen} onPick={id => { pick(id); show(); }} multi={multi} onMulti={(id, n) => {
      const last = recipe.multi?.[way];
      // The last strike taken out of a set takes the set along.
      if (!n && last?.every(strike => strike.id === id)) setWay(0);
      change(now => setStrikes(now, way, id, n), 'strikes:' + id);
    }} kits={[...actKits, { id: spellKit, name: msg('Заклинание'), art: spellArt }]} onAdd={kit => { if (kit === spellKit) setSpells(true); else grow(now => addKit(now, kit)); }} />
    <Ways recipe={recipe} way={way} onWay={setWay} onChange={change} />
    <Magic recipe={recipe} onChange={change} />
    <ActComposer data-part="composer" act={draft} abilities={abilityList} conditions={statusList} terms={draft ? termsFor(draft) : []} arts={actArts}
      onChange={press => { if (chosen !== null) edited(chosen, press); }}
      onCopy={() => { if (chosen !== null && draft) grow(now => copyAct(now, chosen, draft.art)); }}
      onRemove={() => {
        const at = recipe.acts.findIndex(({ act }) => act.id === chosen), next = recipe.acts[at + 1] ?? recipe.acts[at - 1];
        if (chosen !== null) change(now => dropAct(now, chosen));
        if (next) pick(next.act.id);
        setWay(0);
      }} />
    {thrown && <TrialRoll result={result} onRoll={roll} data-part="trial" />}
    {spells && <SpellPicker recipe={recipe} onClose={() => setSpells(false)} onPick={(spell, limit) => { setSpells(false); grow(now => addSpell(now, spell, limit)); }} />}
  </section>;
}
