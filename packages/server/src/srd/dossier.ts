import { damageName } from '@garizs/dnd-core/damageTypes';
import { stateOf } from '@garizs/dnd-core/data/states';
import { bookCreatures } from '@garizs/dnd-core/book';

type Dossier = { defenses?: string; features?: string };

// SRD 5.1 pp. 261–357, 366–403. Only literal Russian captions may leave
// this module. Never fall back to a source sentence, stat block or id.
const protection = [
  ['Damage Vulnerabilities ', 'Уязвимость'],
  ['Damage Resistances ', 'Сопротивление'],
  ['Damage Resistance ', 'Сопротивление'],
  ['Damage Immunities ', 'Иммунитет к урону'],
  ['Condition Immunities ', 'Иммунитет к состояниям'],
] as const;

const terms = new Map<string, string>([
  ['acid', 'кислота'], ['bludgeoning', 'дробящий'], ['cold', 'холод'], ['fire', 'огонь'],
  ['lightning', 'электричество'], ['necrotic', 'некротический'], ['piercing', 'колющий'],
  ['poison', 'яд'], ['psychic', 'психический'], ['radiant', 'излучение'],
  ['slashing', 'рубящий'], ['thunder', 'звук'],
  ['blinded', 'ослеплён'], ['charmed', 'очарован'], ['deafened', 'оглох'],
  ['exhaustion', 'истощён'], ['frightened', 'испуган'], ['grappled', 'схвачен'],
  ['paralyzed', 'парализован'], ['petrified', 'окаменел'], ['poisoned', 'отравлен'],
  ['prone', 'сбит с ног'], ['restrained', 'опутан'], ['stunned', 'ошеломлён'],
  ['unconscious', 'без сознания'],
]);

// Match the entire clause before splitting a simple list. Dropping the
// qualifier would turn conditional protection into unconditional protection.
const physical = 'bludgeoning, piercing, and slashing from nonmagical attacks';
const mundane = 'дробящий, колющий и рубящий от немагических атак';
const clauses = new Map<string, string>([
  [physical, mundane],
  [physical + " that aren't adamantine", mundane + ' без адамантина'],
  [physical + " that aren't silvered", mundane + ' без серебрения'],
  [physical + ' not made with silvered weapons', mundane + ' без серебрения'],
  ["piercing and slashing from nonmagical attacks that aren't adamantine",
    'колющий и рубящий от немагических атак без адамантина'],
  ['piercing from magic weapons wielded by good creatures',
    'колющий от магического оружия в руках добрых существ'],
  ['damage from spells', 'урон от заклинаний'],
  // Archmage, p. 395. The GM can reveal defenses without revealing the spell list.
  ['nonmagical bludgeoning, piercing, and slashing (from stoneskin)',
    'немагический дробящий, колющий и рубящий при действии защитного заклинания'],
]);

/** The same words for a creature that has no text of the book: see mob-record.ts. */
export const damageWords = (type: string): string => terms.get(type) ?? damageName(type);
export const conditionWords = (id: string): string => terms.get(id) ?? stateOf(id)?.name.toLowerCase() ?? id;
export const mundaneWords = 'от немагических атак';

function defenses(lines: string[]) {
  const parts: string[] = [];
  for (const line of lines) {
    const field = protection.find(([start]) => line.startsWith(start));
    if (!field) continue;
    const [start, label] = field;
    const clausesRu = [];
    for (const clause of line.slice(start.length).split('; ')) {
      const special = clauses.get(clause);
      if (special) clausesRu.push(special);
      else {
        const list = clause.split(', ').map(word => terms.get(word));
        if (list.includes(undefined)) return;
        clausesRu.push(list.join(', '));
      }
    }
    parts.push(label + ' — ' + clausesRu.join(' / '));
  }
  return parts.join(' · ');
}

// Only trait headings between Challenge and Actions. Titles that include
// the creature's identity get neutral wording, even when the name is hidden.
// Omit usage counts, form restrictions and spell lists from this short index.
const titles = new Map<string, string>([
  ['Aberrant Ground', 'Искажённая почва'],
  ['Acid Absorption', 'Поглощение кислоты'],
  ['Adhesive', 'Липкая поверхность'],
  ['Aggressive', 'Агрессивность'],
  ['Air Form', 'Воздушная форма'],
  ['Ambusher', 'Засада'],
  ['Amorphous', 'Бесформенность'],
  ['Amphibious', 'Земноводность'],
  ['Angelic Weapons', 'Ангельское оружие'],
  ['Antimagic Susceptibility', 'Чувствительность к антимагии'],
  ['Assassinate', 'Ликвидация'],
  ['Aversion of Fire', 'Боязнь огня'],
  ['Barbed Hide', 'Шипастая шкура'],
  ['Beast of Burden', 'Вьючное животное'],
  ['Berserk', 'Неистовство'],
  ['Blind Senses', 'Ориентация без зрения'],
  ['Blood Frenzy', 'Кровавое безумие'],
  ['Bound', 'Магическая связь'],
  ['Brave', 'Храбрость'],
  ['Brute', 'Грубая сила'],
  ['Charge', 'Натиск'],
  ['Confer Fire Resistance', 'Дар защиты от огня'],
  ['Consume Life', 'Поглощение жизни'],
  ['Corrode Metal', 'Разъедание металла'],
  ['Corrosive Form', 'Едкое тело'],
  ['Cunning Action', 'Хитрое действие'],
  ['Damage Transfer', 'Перенос урона'],
  ['Dark Devotion', 'Тёмная преданность'],
  ['Death Burst', 'Предсмертный взрыв'],
  ['Death Throes', 'Предсмертная агония'],
  ['Devil\'s Sight', 'Дьявольское зрение'],
  ['Divine Awareness', 'Божественная проницательность'],
  ['Divine Eminence', 'Божественное величие'],
  ['Duergar Resilience', 'Врождённая стойкость'],
  ['Earth Glide', 'Скольжение сквозь землю'],
  ['Echolocation', 'Эхолокация'],
  ['Elemental Demise', 'Стихийная гибель'],
  ['Ephemeral', 'Эфемерность'],
  ['Ethereal Jaunt', 'Эфирный переход'],
  ['Ethereal Sight', 'Эфирное зрение'],
  ['Evasion', 'Увёртливость'],
  ['False Appearance', 'Обманчивая внешность'],
  ['Faultless Tracker', 'Безошибочное выслеживание'],
  ['Fear Aura', 'Аура страха'],
  ['Fey Ancestry', 'Наследие фей'],
  ['Fire Absorption', 'Поглощение огня'],
  ['Fire Aura', 'Огненная аура'],
  ['Fire Form', 'Огненная форма'],
  ['Flyby', 'Облёт'],
  ['Freedom of Movement', 'Свобода перемещения'],
  ['Freeze', 'Замерзание'],
  ['Gibbering', 'Бессвязный лепет'],
  ['Gnome Cunning', 'Гномья хитрость'],
  ['Grappler', 'Борьба'],
  ['Grasping Tendrils', 'Хваткие щупальца'],
  ['Heated Body', 'Раскалённое тело'],
  ['Heated Weapons', 'Раскалённое оружие'],
  ['Hellish Rejuvenation', 'Адское возрождение'],
  ['Hellish Weapons', 'Адское оружие'],
  ['Hold Breath', 'Задержка дыхания'],
  ['Horrific Appearance', 'Ужасающий облик'],
  ['Ice Walk', 'Хождение по льду'],
  ['Ignited Illumination', 'Свет при воспламенении'],
  ['Illumination', 'Свечение'],
  ['Immutable Form', 'Неизменная форма'],
  ['Incorporeal Movement', 'Бестелесное перемещение'],
  ['Innate Spellcasting', 'Врождённое колдовство'],
  ['Inscrutable', 'Непостижимость'],
  ['Invisibility', 'Невидимость'],
  ['Iron Scent', 'Чутьё на железо'],
  ['Keen Hearing', 'Острый слух'],
  ['Keen Hearing and Sight', 'Острый слух и зрение'],
  ['Keen Hearing and Smell', 'Острый слух и нюх'],
  ['Keen Senses', 'Обострённые чувства'],
  ['Keen Sight', 'Острое зрение'],
  ['Keen Sight and Smell', 'Острое зрение и нюх'],
  ['Keen Smell', 'Острый нюх'],
  ['Labyrinthine Recall', 'Память на лабиринты'],
  ['Legendary Resistance', 'Легендарное сопротивление'],
  ['Light Sensitivity', 'Чувствительность к свету'],
  ['Lightning Absorption', 'Поглощение электричества'],
  ['Limited Amphibiousness', 'Ограниченная земноводность'],
  ['Limited Magic Immunity', 'Частичная невосприимчивость к магии'],
  ['Limited Telepathy', 'Ограниченная телепатия'],
  ['Magic Resistance', 'Сопротивление магии'],
  ['Magic Weapons', 'Магическое оружие'],
  ['Martial Advantage', 'Боевое преимущество'],
  ['Mimicry', 'Подражание звукам'],
  ['Misty Escape', 'Побег в виде тумана'],
  ['Mucous Cloud', 'Облако слизи'],
  ['Multiple Heads', 'Много голов'],
  ['Nimble Escape', 'Ловкий побег'],
  ['Ooze Cube', 'Кубическая форма'],
  ['Pack Tactics', 'Тактика стаи'],
  ['Petrifying Gaze', 'Окаменяющий взгляд'],
  ['Pounce', 'Прыжок на добычу'],
  ['Probing Telepathy', 'Проникающая телепатия'],
  ['Rampage', 'Буйство'],
  ['Reactive', 'Быстрая реакция'],
  ['Reactive Heads', 'Быстрая реакция голов'],
  ['Reckless', 'Безрассудство'],
  ['Reflective Carapace', 'Отражающий панцирь'],
  ['Regeneration', 'Регенерация'],
  ['Rejuvenation', 'Возрождение'],
  ['Relentless', 'Неутомимость'],
  ['Running Leap', 'Прыжок с разбега'],
  ['Rust Metal', 'Разрушение металла ржавчиной'],
  ['Sense Magic', 'Чувство магии'],
  ['Shadow Stealth', 'Скрытность во мраке'],
  ['Shapechanger', 'Смена облика'],
  ['Shark Telepathy', 'Телепатия с акулами'],
  ['Shielded Mind', 'Защищённый разум'],
  ['Siege Monster', 'Разрушение укреплений'],
  ['Sneak Attack', 'Скрытая атака'],
  ['Snow Camouflage', 'Маскировка в снегу'],
  ['Speak with Beasts and Plants', 'Разговор с животными и растениями'],
  ['Spell Storing', 'Хранение заклинаний'],
  ['Spellcasting', 'Колдовство'],
  ['Spider Climb', 'Лазание по стенам'],
  ['Standing Leap', 'Прыжок с места'],
  ['Steadfast', 'Стойкость'],
  ['Stench', 'Зловоние'],
  ['Stone Camouflage', 'Каменная маскировка'],
  ['Sunlight Sensitivity', 'Чувствительность к солнечному свету'],
  ['Sunlight Weakness', 'Слабость при солнечном свете'],
  ['Sure-Footed', 'Твёрдая поступь'],
  ['Surprise Attack', 'Внезапная атака'],
  ['Swarm', 'Единая стая'],
  ['Tail Spike Regrowth', 'Восстановление шипов на хвосте'],
  ['Telepathic Bond', 'Телепатическая связь'],
  ['Trampling Charge', 'Сокрушительный натиск'],
  ['Transparent', 'Прозрачность'],
  ['Treasure Sense', 'Чутьё на сокровища'],
  ['Tree Stride', 'Переход через деревья'],
  ['Tunneler', 'Прокладывание туннелей'],
  ['Turn Resistance', 'Сопротивление изгнанию'],
  ['Turning Defiance', 'Противодействие изгнанию'],
  ['Two Heads', 'Две головы'],
  ['Two-Headed', 'Двуглавость'],
  ['Undead Fortitude', 'Стойкость нежити'],
  ['Underwater Camouflage', 'Подводная маскировка'],
  ['Vampire Weaknesses', 'Особые слабости'],
  ['Variable Illumination', 'Переменное свечение'],
  ['Wakeful', 'Неусыпность'],
  ['Water Breathing', 'Подводное дыхание'],
  ['Water Form', 'Водная форма'],
  ['Water Susceptibility', 'Чувствительность к воде'],
  ['Web Sense', 'Чувство паутины'],
  ['Web Walker', 'Хождение по паутине'],
]);

function extract(text: string): Dossier {
  const lines = text.split('\n');
  const challenge = lines.findIndex(line => line.startsWith('Challenge '));
  if (challenge < 0) return {};
  const result: Dossier = {};
  const defense = defenses(lines.slice(0, challenge));
  if (defense && defense.length <= 400) result.defenses = defense;
  const traits = [];
  for (const line of lines.slice(challenge + 1)) {
    if (/^(Actions|Reactions|Legendary Actions|Variant:)/.test(line)) break;
    const heading = /^([A-Za-z '-]+)(?: \([^)]+\))?\./.exec(line);
    if (!heading) continue;
    const caption = titles.get(heading[1]!);
    if (caption) traits.push(caption);
  }
  const features = traits.join(' · ');
  if (features && features.length <= 800) result.features = features;
  return result;
}

const cards = new Map(bookCreatures.map(m => [m.id, extract(m.text)]));

export function srdDossier(id: string): Dossier {
  // The GM edits an independent copy. Never return the catalogue's object.
  return { ...cards.get(id) };
}
