import { expect, it } from 'vitest';
import { srdDossier } from '../src/srd/dossier.ts';
import { bookCreatures } from '@garizs/dnd-core/book';
import { creatures } from '@garizs/dnd-core/data/creatures';

it('offers only independent, bounded Russian labels across the full SRD 5.1 catalogue', () => {
  expect(bookCreatures).toHaveLength(317);
  let defenses = 0, features = 0, headings = 0;
  for (const m of bookCreatures) {
    const card = srdDossier(m.id);
    expect(Object.keys(card).every(key => key === 'defenses' || key === 'features')).toBe(true);
    for (const [field, line] of Object.entries(card)) {
      expect(line.length, m.id).toBeLessThanOrEqual(field === 'defenses' ? 400 : 800);
      // No source text, ids, formulae, hidden scores, newlines or spell lists.
      expect(line, m.id).toMatch(/^[А-ЯЁ][а-яёА-ЯЁ ,/·—-]+$/u);
      expect(line.toLowerCase(), m.id).not.toContain(creatures[m.id]!.name.toLowerCase());
      expect(line, m.id).not.toMatch(/(?:КД|ХП)|класс доспеха|хиты|скорость|инициатива/iu);
    }
    const header = m.text.split('\nChallenge ')[0]!;
    const fields = header.match(/^(?:Damage (?:Resistances?|Immunities|Vulnerabilities)|Condition Immunities) /gm);
    expect(card.defenses?.split(' · ').length ?? 0, m.id).toBe(fields?.length ?? 0);
    if (card.defenses) defenses++;
    if (card.features) {
      features++;
      headings += card.features.split(' · ').length;
    }
  }
  expect({ defenses, features, headings }).toEqual({ defenses: 156, features: 262, headings: 507 });
});

it('preserves the scope of damage and condition immunities, vulnerabilities and exceptions', () => {
  // SRD 5.1 pp. 315, 326, 341, 346 and 395.
  expect(srdDossier('skeleton')).toEqual({
    defenses: 'Уязвимость — дробящий · Иммунитет к урону — яд · Иммунитет к состояниям — истощён, отравлен',
  });
  expect(srdDossier('clay-golem').defenses).toContain('от немагических атак без адамантина');
  expect(srdDossier('werebear').defenses).toContain('от немагических атак без серебрения');
  expect(srdDossier('rakshasa').defenses).toContain('колющий от магического оружия в руках добрых существ');
  expect(srdDossier('archmage')).toEqual({
    defenses: 'Сопротивление — урон от заклинаний / немагический дробящий, колющий и рубящий при действии защитного заклинания',
    features: 'Сопротивление магии · Колдовство',
  });
});

it('keeps trait titles separate from actions, named traits, damage lines and variant sidebars', () => {
  // SRD 5.1 pp. 268, 305, 315, 344, 352, 389–391, 393.
  expect(srdDossier('cloaker')).toEqual({
    features: 'Перенос урона · Обманчивая внешность · Чувствительность к свету',
  });
  expect(srdDossier('duergar').features).toContain('Врождённая стойкость');
  expect(srdDossier('shadow').features).toContain('Скрытность во мраке');
  expect(srdDossier('vampire').features).toContain('Особые слабости');
  expect(srdDossier('spider').features).toContain('Лазание по стенам');
  expect(srdDossier('swarm-of-insects').features).toBe('Единая стая');
  expect(srdDossier('wolf')).toEqual({ features: 'Острый слух и нюх · Тактика стаи' });
  expect(srdDossier('goblin')).toEqual({ features: 'Ловкий побег' });
});

it('returns editable copies and no default disclosure for missing or empty entries', () => {
  for (const id of ['ogre', '', 'toString', '__proto__', 'Goblin', 'goblin\n', 'unknown']) {
    expect(srdDossier(id)).toEqual({});
  }
  const first = srdDossier('goblin');
  first.features = 'Подмена';
  first.defenses = 'Другая карточка';
  expect(srdDossier('goblin')).toEqual({ features: 'Ловкий побег' });
});
