import { damageName } from '@garizs/dnd-core/damageTypes';
import type { DamageType } from '@garizs/dnd-core/items';
import { challenges, type Danger } from '@garizs/dnd-core/challenge';
import { crOf, setDanger } from '@garizs/dnd-core/mob';
import { formatMod } from '@garizs/dnd-core/notation';
import { SelectField } from '@garizs/dnd-ui/Fields';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { ChallengeMeter } from '@garizs/dnd-ui/table/MobBuilder';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useMemo } from 'react';
import type { OwnMobItem } from '@vtt/shared/table/library.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { msg } from '../table/i18n.ts';
import { fromNames } from './book-card.ts';
import type { MobEdit } from './MobBody.tsx';

/* How dangerous the mob is and why, over the editor. Core counts, here are only the words and the number of the GM's own. */

const round = 3;
const factorText = (n: number) => String(n).replace('.', ',');
export type DangerLine = { name: string; value: string; notes: string[] };
const some = (...lines: (string | false | 0 | undefined)[]) => lines.filter((line): line is string => !!line);

export function defenceLines({ hp, ac, factor, regeneration, armor: { magic, saves, flight, parry } }: Danger['defence']): DangerLine[] {
  return [
    { name: msg('Хиты в расчёте'), value: String(hp), notes: some(factor !== 1 && msg`× ${factorText(factor)} за защиту от обычного оружия`, !!regeneration && msg`+${round * regeneration} за регенерацию в трёх раундах`) },
    { name: msg('КД в расчёте'), value: String(ac), notes: some(magic && msg`+${magic} против магии`, saves && msg`+${saves} за спасброски с мастерством`, flight && msg`+${flight} за полёт с дальней атакой`, parry && msg`+${parry} за парирование`) },
  ];
}
export function offenceLines({ damage, by, number, pack }: Danger['offence']): DangerLine[] {
  return [
    { name: msg('Урон за раунд'), value: String(damage), notes: [] },
    ...(by !== 'none' && number !== undefined ? [{ name: by === 'attack' ? msg('Бонус атаки') : msg('Сложность спасброска'), value: by === 'attack' ? formatMod(number) : String(number), notes: some(pack && msg`+${pack} за стаю`) }] : []),
  ];
}
/** What the book gives no numbers for: the GM weighs it himself. */
export function uncountedText(list: Danger['uncounted']): string[] {
  const of = (kind: string) => list.flatMap(one => one.kind === kind && 'name' in one ? [one.name] : []), damage = (kind: string) => of(kind).map(type => damageName(type as DamageType)).join(', ');
  const line = (name: string, what: string) => what && `${name}: ${what}`;
  return some(line(msg('Действия'), of('act').join(', ')), line(msg('Особенности'), of('trait').join(', ')), line(msg('Состояния от ударов'), of('status').join(', ')),
    line(msg('Защита от урона'), [damage('guard'), ...list.flatMap(one => one.kind === 'ward' ? [fromNames[one.name]] : [])].filter(Boolean).join(', ')), line(msg('Уязвимость'), damage('weak')), list.some(({ kind }) => kind === 'legendary') && msg('Легендарные действия'));
}

const Part = ({ part, name, cr, lines }: { part: string; name: string; cr: string; lines: readonly DangerLine[] }) => <section data-part={part}>
  <h3><span>{name}</span><b>{'≈ ' + cr}</b></h3>
  <dl>{lines.map(({ name, value, notes }) => <div key={name}><dt>{name}</dt><dd><b>{value}</b>{notes.map(note => <small key={note}>{note}</small>)}</dd></div>)}</dl>
</section>;

export function MobDanger({ recipe, onEdit }: Pick<OwnMobItem, 'recipe'> & { onEdit: MobEdit }) {
  const { cr, own, rule, exact, danger: { defence, offence, mastery, uncounted } } = useMemo(() => crOf(recipe), [recipe]), left = uncountedText(uncounted), byRule = (exact ? '' : '≈ ') + rule;
  const set = (value: string | null) => onEdit(mob => ({ ...mob, recipe: setDanger(mob.recipe, value) }), 'danger'), back = exact ? msg`В книге ${rule}. Вернуть` : msg`По расчёту ${byRule}. Вернуть`;
  return <ChallengeMeter className="prep-mob-cr" data-testid={testId('prep-mob-danger')} cr={own ? cr : byRule} own={own} defence={defence} offence={offence}
    about={msg`Урон за раунд ≈ ${offence.damage} · мастерство ${formatMod(mastery)}`}>
    <div className="prep-danger">
      <div className="prep-danger-own">
        <h3><span>{msg('Опасность')}</span></h3>
        <span className="tb-own" data-own={own || undefined}>
          <SelectField className="tb-choice" data-part="own" data-own={own || undefined} aria-label={msg('Опасность моба')} data-hint={msg('Поставить свою опасность')} value={cr} onValueChange={set}>
            {challenges.map(row => <option key={row.cr} value={row.cr}>{row.cr === rule ? byRule : row.cr}</option>)}
          </SelectField>
          {own && <ToolButton className="tb-own-back" data-part="back" sign="edit" signSize={14} hint={back} label={msg('Опасность') + '. ' + back} onClick={() => set(null)}><Sign id="undo" size={14} /></ToolButton>}
        </span>
        {recipe.book && !(exact && !own) && <small data-part="book">{msg`В книге ${recipe.book.cr}`}</small>}
      </div>
      {own && <p>{msg`Опасность вы поставили сами. По расчёту вышло бы ${byRule}, бонус мастерства от неё не меняется.`}</p>}
      <p>{exact ? msg`Опасность ${rule} напечатана в книге. Числа ниже посчитаны, после правки опасность станет по ним.`
        : msg('Посчитано по книге: три раунда, средний урон, область бьёт двоих. Опасность лежит посередине между защитой и атакой.')}</p>
      <Part part="defence" name={msg('Защита')} cr={defence.cr} lines={defenceLines(defence)} />
      <Part part="offence" name={msg('Атака')} cr={offence.cr} lines={offenceLines(offence)} />
      <section data-part="uncounted"><h3><span>{msg('Не учтено')}</span></h3>
        {left.length ? <ul>{left.map(line => <li key={line}>{line}</li>)}</ul> : <p>{msg('Учтено всё, что есть у моба.')}</p>}</section>
    </div>
  </ChallengeMeter>;
}
