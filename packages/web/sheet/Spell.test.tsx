import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { TableSpellProps } from '@sheet/table/bridge';
import { Spell } from './Spell.tsx';

// Exercise the actual spell dialog without mounting a map, socket or catalog.
const session = vi.hoisted(() => vi.fn());
vi.mock('./Session.tsx', () => ({ useSession: session }));
vi.mock('./TableMap.tsx', () => ({ SpellMap: () => null }));
vi.mock('@sheet/data/personal', () => ({ catalogFor: () => ({ spells: {} }) }));
vi.mock('@sheet/rules/dice', () => ({ formatDice: () => '' }));
vi.mock('@sheet/rules/acts', () => ({ spellEconomy: () => ({ economy: 'action' }), ECONOMY_RU: { action: 'Действие' } }));
vi.mock('@sheet/rules/listedSpells', () => ({ spellListKey: () => 'wizard:detect-magic:' }));

function dialog(combat: boolean, ritualOnly = false, id = 'detect-magic', manual = false) {
  session.mockReturnValue({ view: {
    self: 'seat', locationId: 'scene', sheet: { characterId: 'hero', revision: 1 },
    tokens: [{ kind: 'hero', id: 'seat', slots: { revision: 1 } }],
    initiative: combat ? { revision: 1 } : undefined,
  } });
  const spell = { id, cast: '1 действие', level: 1, range: 'На себя', conc: true };
  const props = {
    c: { id: 'hero' }, access: { spell, classId: 'wizard', ritualOnly },
    source: ritualOnly ? undefined : { kind: 'spellcasting', id: 'spellcasting:3' },
    result: { spell, slot: 3, manual }, ritual: { result: { spell, slot: 1 }, blocked: null },
  } as TableSpellProps;
  return renderToStaticMarkup(<Spell {...props} />);
}

it('adds ten minutes to the original casting time and uses the base level for a ritual (PHB 2014 pp. 201–202)', () => {
  const html = dialog(false);
  expect(html).toContain('Ячейка 3 ур.');
  expect(html).toContain('1 действие + 10 минут · 1 ур.');
  expect(html).toContain('Завершить ритуал · без ячейки');
  expect(html).not.toContain('disabled');
  const ritualOnly = dialog(false, true);
  expect(ritualOnly).not.toContain('data-testid="sheet-cast"');
  expect(ritualOnly).toContain('1 действие + 10 минут · 1 ур.');
});

it('reserves ritual completion for outside combat without disabling an ordinary cast (table policy)', () => {
  const html = dialog(true);
  expect(html).toContain('Завершить ритуал можно вне боя.');
  expect(html).toMatch(/data-testid="sheet-ritual"[^>]*disabled/);
  expect(html).not.toMatch(/data-testid="sheet-cast"[^>]*disabled/);
});

it('disables an unplaced automatic area and explains each payment-only cast before confirmation', () => {
  const auto = dialog(true, false, 'fireball');
  expect(auto).toMatch(/data-testid="sheet-cast"[^>]*disabled/);
  expect(auto).toContain('Выберите форму области');
  expect(auto).toContain('data-testid="aim-resolve"');
  for (const manual of [dialog(true), dialog(true, false, 'fireball', true)]) {
    expect(manual).toContain('Эффект определит мастер');
    expect(manual).toContain('Списать вручную');
    expect(manual).not.toContain('data-testid="aim-resolve"');
  }
});
