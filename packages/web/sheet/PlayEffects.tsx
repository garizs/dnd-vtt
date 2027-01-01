import { effectSigns, type Sign } from '@garizs/dnd-core/influence';
import { isExhaustion, stateOf } from '@garizs/dnd-core/data/states';
import type { Mod } from '@garizs/dnd-core/mechanic';
import { MechanicCard } from '@garizs/dnd-ui/Mechanics';
import { EffectList } from '@garizs/dnd-ui/Moments';
import type { EffectView } from '@garizs/dnd-ui/play';
import { hostile } from '../../shared/src/table/footprint.ts';
import type { Token, View } from '../../shared/src/table/protocol.ts';
import type { Send } from '../src/table/connection.ts';
import { EffectSequence } from '../src/table/EffectSequence.tsx';
import { markArt } from '../src/table/battle.ts';
import { applications, hasOwnSign, termOf } from '../src/table/effect-display.ts';
import { msg } from '../src/table/i18n.ts';
import { uiLabels } from '../src/table/ui-labels.ts';
import { wayOut } from './escapes.ts';

/** Whether an influence is against its bearer. It is only a colour and a sign: Core counts them. */
function hurts(mod: Mod): boolean {
  if ('to' in mod) return mod.mode === 'disadvantage' || mod.sign === -1 || (mod.flat ?? 0) < 0;
  if ('against' in mod) return mod.mode === 'advantage';
  if ('stat' in mod) return (mod.flat ?? 0) < 0 || (mod.times ?? 1) < 1;
  if ('damage' in mod) return mod.how === 'weak';
  return 'crit' in mod || 'autoFail' in mod || 'forbid' in mod || 'failCheck' in mod || 'move' in mod;
}
/** What an enemy leaves behind may still be on the side of the hero: his armour against the second blow. */
const helps = (mod: Mod) => 'stat' in mod && !hurts(mod);

/** What acts on the hero, in the order of the table. The server has already left out the secrets of the GM. */
export function effectViews(view: View, me: Token): EffectView[] {
  const groups = applications((me.effects ?? []).filter(e => e.uid !== me.rageClock));
  const all = groups.map(({ main: effect, parts, focus }): EffectView => {
    const { uid, name, art, from } = effect, held = !!focus, escape = me.escapes?.find(one => parts.some(e => one.uid === e.uid));
    const source = view.tokens.find(t => t.id === from);
    const signs: Sign[] = [], mods: Mod[] = [];
    for (const part of parts) {
      const active = [...part.mods, ...part.conditions.flatMap(id => stateOf(id)?.mods ?? [])];
      mods.push(...active);
      signs.push(...effectSigns({ mods: active, conditions: [], chosen: part.chosen, until: part.until, tick: part.tick, reacts: part.reacts, signs: part.signs }, true));
    }
    const foe = !!source && hostile(me, source) && !(mods.length && mods.every(helps));
    return {
      key: uid, name, art: markArt(art), left: termOf(effect, view), tone: held ? 'own' : foe || parts.some(p => p.foul || isExhaustion(p)) || mods.some(hurts) ? 'bad' : 'good',
      what: held ? msg('Концентрация') : '', signs: [...new Map(signs.map(sign => [sign.say, sign])).values()],
      ...(escape && { way: wayOut(escape) }),
      ...(source && source.id !== me.id && { from: source.name }),
    };
  });
  // Knocked down twice is still lying once. What differs, the terms and the sources, is named together.
  const same = new Map<string, EffectView[]>();
  for (const [i, one] of all.entries()) {
    // Two independent spells need their own clocks, even with the same title and bonus.
    const kind = hasOwnSign(groups[i]!.main) ? 'spell:' + one.key : JSON.stringify([one.name, one.art, one.tone, one.what, one.signs, one.way]);
    same.set(kind, [...same.get(kind) ?? [], one]);
  }
  const joined = (parts: (string | undefined)[], by: string) => [...new Set(parts.filter(Boolean))].join(by);
  return [...same.values()].map(list => {
    const left = joined(list.map(one => one.left), ' · '), from = joined(list.map(one => one.from), ', ');
    return { ...list[0]!, ...(left && { left }), ...(from && { from }) };
  });
}

/** Over the fight, like every other card. A guest, too, can release concentration. The sheet also knows how to end rage. */
export function EffectCard({ effects, onEnd, onClose, view, token, send, disabled }: {
  effects: readonly EffectView[]; onEnd?(key: string): void; onClose(): void;
  view: View; token: Token; send: Send; disabled: boolean;
}) {
  const end = (uid: string) => {
    if (disabled) return;
    if (token.effects?.some(e => e.uid === uid && e.concentration === uid)) send({ type: 'releaseFocus', id: token.id, uid });
    else onEnd?.(uid);
    // Nothing else to read here, and the end may ask for a save at once: «Трансформация Тензера».
    if (effects.length === 1) onClose();
  };
  return <MechanicCard open kind="effect" mode="read" title={uiLabels.effectsOnMe} onClose={onClose}>
    <EffectList effects={effects} onEnd={end} />
    <EffectSequence {...{ view, token, send, disabled }} />
  </MechanicCard>;
}
