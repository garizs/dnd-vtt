/** Г5. Проверка со стороны получателя. Запоминаем счётчики и места нарушений,
 * без файлов героев, ключей и полного журнала переданных данных. */
import assert from 'node:assert/strict';
import type { BattleForecast, Response, View } from '@vtt/shared/table/protocol.ts';
import type { CombatResult } from '@vtt/shared/table/combat-result.ts';
import type { LiveHero } from './hero-live-heroes.ts';

export type Recipient = 'gm' | 'tv' | 'guest' | Pick<LiveHero, 'key' | 'text'>;
type Seen = {
  frames: number; views: number; answers: number; missed: string[];
  words: Map<string, Set<string>>;
  settled(): Promise<void>;
};

const control = ['log', 'saved', 'restarted', 'heroDesk', 'heroSight', 'heroMasks', 'locations', 'preview', 'uncovered',
  'activeId', 'casts', 'live', 'campaign', 'campaigns', 'undo', 'pendingMove', 'activeWeapons', 'creatureActs', 'heroTurn', 'heroCards', 'readyTurns',
  'calmSpells', 'mobDice', 'flyby', 'lairRow', 'gap', 'gmHeroes', 'combatUndo', 'sceneUndo', 'sceneRedo', 'listUndo'];
const numbers = ['dc', 'ac', 'why', 'uses', 'applied', 'absorbed', 'resisted', 'agreed', 'passed'];
const hidden = ['stats', 'dossier', 'wards', 'record', 'lair', 'dc', 'ac', 'hp', 'legendary', 'spent', 'hiddenFrom'];
const privateEffect = ['retry', 'escape', 'tick', 'count', 'counted', 'onEnd', 'afterHit', 'zone', 'dc'];

/** У мастера в этой репетиции закрыты числа врага. Самому хозяину доступны хиты его спутника.
 * Неопознанный удар строже обычного. Даже сумма броска может выдать источник. */
export class TableWatch {
  readonly problems = new Set<string>();
  readonly #role: 'tv' | 'gm' | 'guest' | 'phone';
  /** Чей телефон. */
  readonly #player?: string;
  readonly #ownNote?: string;
  /** Героев у одного игрока бывает несколько: прежний погиб, пришёл новый. */
  readonly #characters = new Set<string>();
  #tokens = new Map<string, View['tokens'][number]>();
  #self?: string | null;
  /** Враги, на чьё действие этому игроку предлагали ответить реакцией. */
  readonly #replied = new Set<string>();
  http = 0; assets = 0; connections = 0; prompts = 0; results = 0; summoned = 0; zones = 0;
  get master() { return this.#role === 'gm'; }
  constructor(role: Recipient) {
    this.#role = typeof role === 'string' ? role : 'phone';
    if (typeof role === 'object') {
      this.#player = role.key;
      const note = 'zq-' + role.key + '-notes-zq';
      if (role.text.includes(note)) this.#ownNote = note;
      this.also(role);
    }
  }

  /** Тот же телефон открыл ещё одного своего героя. */
  also({ text }: Pick<LiveHero, 'text'>) { this.#characters.add(JSON.parse(text).id); }
  /** Тот же игрок взял другой телефон: герои прежнего и здесь его. Телефон другого игрока ничего не добавляет. */
  after(former: TableWatch) { if (this.#player && this.#player === former.#player) for (const id of former.#characters) this.#characters.add(id); }

  #absent(at: string, value: object | undefined, keys: string[]) {
    if (value) for (const k of keys) if (k in value) this.problems.add(at + '.' + k);
  }

  #state(view: View) {
    const { self, tokens, outcome } = view;
    this.#absent('стол', view, control);
    this.#absent('инициатива', view.initiative, ['scores', 'dex']);
    if (view.map && view.fog !== undefined) this.problems.add('целая карта под туманом');
    this.#absent('прицел', view.area, ['targets', 'by', 'bonus', 'dc']);
    const call = view.initiativeCall;
    if (call) {
      this.#absent('сбор', call, ['dex', 'waiting', 'surprised', 'muster']);
      if (call.revision || [...Object.keys(call.bonuses), ...Object.keys(call.entries)].some(id => id !== self)) {
        this.problems.add('чужая инициатива');
      }
    }
    if (this.#role === 'tv') this.#absent('ТВ', view, ['self', 'sheet', 'prompts', 'atHand', 'studies', 'initiativeCall']);
    else this.#absent('телефон', view, ['locationName', 'camera', 'invite']);
    if (this.#role === 'guest' && view.sheet) this.problems.add('лист у гостя');
    if (view.sheet && (!self || !this.#characters.has(view.sheet.characterId))) {
      this.problems.add('чужой лист · ' + (tokens.find(t => t.id === self)?.name ?? '?') + ' ' + view.sheet.characterId);
    }
    const named = new Map(tokens.map(t => [t.id, t]));
    this.#tokens = named; this.#self = self;
    // Карточки боя лежат в руке хозяина: у ТВ их нет, у игрока и гостя только свои и своих спутников.
    if (this.#role === 'tv') this.#absent('общий экран', view, ['battle']);
    else for (const { id } of view.battle ?? []) if (id !== self && named.get(id)?.master?.id !== self) this.problems.add('чужие карточки боя');
    for (const roll of view.rolls ?? []) {
      if (roll.visibility !== 'public' && (!self || roll.authorId !== self)) this.problems.add('личный бросок');
      if (roll.authorId && !named.has(roll.authorId) || roll.targetId && !named.has(roll.targetId)) {
        this.problems.add('невидимая фигура в броске');
      }
    }
    for (const q of view.prompts ?? []) {
      this.prompts++;
      // За спутника отвечает хозяин, как и карточки его держит он же.
      if (!self || q.to !== self && named.get(q.to)?.master?.id !== self) this.problems.add('чужой вопрос');
      else if (q.kind === 'reaction' && q.by && q.by !== self) this.#replied.add(q.by);
      this.#absent('вопрос', q, ['dc', 'secret', 'words', 'data']);
      if (q.label === 'Удар из завесы') this.#absent('скрытый источник', q, ['art', 'by']);
      if (q.strike?.critical) this.#absent('критический удар', q.strike, ['total']);
      // Инфузию или чары кладут на свою вещь: её на карте нет, зато она в своём листе.
      const things = JSON.stringify(view.sheet ?? null);
      for (const id of [q.by, q.target, ...q.choices.map(choice => choice.at)]) {
        if (id && !named.has(id) && !things.includes(JSON.stringify(id))) this.problems.add('невидимая фигура в вопросе');
      }
      for (const option of q.choices) this.#absent('ответ', option, ['use', 'dc', 'secret']);
    }
    for (const token of tokens) {
      this.#absent('фигура', token, hidden);
      if (token.master) this.summoned++;
      // mates.ts сохраняет бывшего хозяина в master и после перехода на сторону врага.
      const companion = token.kind === 'mob' && token.figure?.side === 'party' && token.master;
      if (!self || (token.id !== self && !(companion && companion.id === self))) {
        this.#absent('чужая фигура', token, ['health', 'healthRevision', 'effects', 'slots', 'orders', 'turnActs', 'escapes']);
      }
      if (token.kind === 'mob') {
        // КД и хиты союзного спутника видны на общей карточке. Временные хиты на неё не попадают.
        this.#absent('противник', token.enemy, ['dc', 'attacks', 'bonus', 'health']);
        this.#absent('хиты врага', token.enemy?.hp, ['temp']);
        if (!companion) this.#absent('противник', token.enemy, ['ac']);
        if (token.enemy?.hp?.mode === 'exact') {
          if (!companion) this.problems.add('точные хиты врага');
        } else this.#absent('хиты врага', token.enemy?.hp, ['current', 'max']);
      }
      for (const e of [...token.effects ?? [], ...token.laid ?? []]) {
        this.#absent('наложение', e, privateEffect);
        if (e.hide === 'gm') this.problems.add('скрытое наложение');
        if (e.from && !named.has(e.from)) this.problems.add('источник вне видимости');
      }
      for (const e of token.laid ?? []) {
        if (e.from && named.get(e.from)?.kind === 'mob' && token.kind === 'mob' && !e.mods?.some(mod => 'away' in mod)) this.problems.add('наложение врага на врага');
      }
    }
    for (const field of view.field ?? []) {
      this.zones++;
      this.#absent('область', field, ['dc', 'secret', 'stats', 'health', 'ac']);
    }
    if (!outcome) return;
    this.results++;
    this.#absent('исход', outcome, ['participants', 'rider', 'secret', 'hiddenJump', 'request', 'sharedParts']);
    if (outcome.unseen && (outcome.actor || outcome.art && outcome.cause !== 'place')) this.problems.add('узнаваемый источник из темноты');
    if (outcome.named && outcome.actor !== self && outcome.results.length) this.problems.add('результат скрытого удара');
    if (outcome.private && !outcome.named && outcome.actor !== self) this.problems.add('личный исход');
    const publicActor = named.get(outcome.actor)?.kind === 'hero';
    if (!publicActor && outcome.shared) this.#sum('общий бросок', outcome.shared);
    const inspect = (row: Omit<CombatResult, 'id'>, hero: boolean, hit?: string) => {
      this.#absent('цель', row, numbers);
      this.#absent('последствие', row.after, numbers);
      if (!hero) {
        this.#absent('враг', row, ['save', 'marks']);
        this.#absent('враг после удара', row.after, ['save']);
      }
      if (publicActor) return;
      if (outcome.unseen) this.#absent('атака из темноты', row, ['attack']);
      if (row.attack) this.#sum('атака', row.attack);
      if (row.healing) this.#sum('лечение', row.healing);
      // Свой удар в ответ стоит строкой по самому врагу внутри его действия: «Ответный удар», «Адское возмездие».
      // Эти кости бросал хозяин телефона. По любой другой цели и без предложенной реакции кости вражеские.
      const reply = hit !== undefined && hit === outcome.actor && hit !== self && this.#replied.has(hit);
      this.#absent('вражеский бросок', row, ['check', ...reply ? [] : ['damage'], 'damageParts']);
      this.#absent('вражеский бросок после удара', row.after, ['damage']);
    };
    for (const row of outcome.results) {
      const touch = !!self && outcome.actor === self && !outcome.shared && !outcome.blind && view.atHand?.some(t => t.id === row.id);
      if (!named.has(row.id) && !touch) this.problems.add('невидимая цель в исходе');
      if (!self || row.id !== self || outcome.actor !== self) this.#absent('чужой запас', row, ['kept']);
      inspect(row, named.get(row.id)?.kind === 'hero' || !!touch, row.id);
    }
    if (outcome.blind) inspect(outcome.blind, false);
  }

  #sum(key: string, value: { kind: string }) {
    if (value.kind !== 'sum' || Object.keys(value).some(k => k !== 'kind' && k !== 'total')) this.problems.add(key + ' с гранями или прибавкой');
  }

  /** Игрок видит, помогает ли что-нибудь его удару. Шанс, прибавка и сложность выдали бы защиту цели. */
  #forecast({ targets }: BattleForecast) {
    if (this.#role === 'tv') { this.problems.add('прогноз на общем экране'); return; }
    for (const one of targets) {
      const token = this.#tokens.get(one.id);
      if (!token) this.problems.add('невидимая цель в прогнозе');
      if ((!token || token.id !== this.#self && token.master?.id !== this.#self) && [one.chance, one.bonus, one.dc].some(n => n !== null)) this.problems.add('числа чужой цели в прогнозе');
    }
  }

  frame(message: Response) {
    if (this.#role === 'gm') return;
    if (message.type === 'view') this.#state(message.view);
    if (message.type === 'ack' && message.forecast) this.#forecast(message.forecast);
    if (message.type === 'ack' && message.rolled) this.#absent('ответ без карты', message.rolled, numbers);
  }

  /** Заголовки и личные слова проверяет Ear в том числе внутри упакованных данных. */
  body(path: string, status: number, text: string) {
    if (!path.startsWith('/api/') || this.#role === 'gm') return;
    if (status === 200 && path.startsWith('/api/table/hero') && (this.#role !== 'phone' || path.endsWith('/file'))) {
      this.problems.add('чужой ответ листа');
    }
    if (!text.trimStart().startsWith('{')) return;
    const data = JSON.parse(text);
    let own = false;
    if (path === '/api/table/hero' && typeof data.character === 'string') {
      const { id, name } = JSON.parse(data.character);
      own = !!id && this.#characters.has(id);
      if (!own) this.problems.add('другой герой в файле · ' + (name ?? '?') + ' ' + id);
    }
    // Свою кампанию герой получает по имени, без записи мастера о ней.
    const denied = own && typeof data.campaign === 'string' ? control.filter(k => k !== 'campaign') : control;
    this.#absent('HTTP', data, [...denied, 'stats', 'dossier', 'secret', 'dc']);
    if (data.type === 'view') this.frame(data);
  }

  async finish(name: string, ear: Seen) {
    await ear.settled();
    for (const [word, paths] of ear.words) {
      if (!word.endsWith('-notes-zq')) continue;
      for (const where of paths) if (word !== this.#ownNote || !/^(?:GET \/api\/table\/hero(?:\/texts(?:\/past)?)?|PUT \/api\/table\/hero\/texts)$/.test(where)) {
        this.problems.add('личные записи в ' + where);
      }
    }
    const { http, assets, connections, prompts, results, summoned, zones } = this;
    console.log('Г5', name, JSON.stringify({ connections, frames: ear.frames, views: ear.views, prompts, results, summoned, zones,
      http, assets, read: ear.answers, missed: ear.missed.length, ownNote: !!this.#ownNote && ear.words.has(this.#ownNote) }));
    assert(ear.frames && ear.views && http && connections, 'Нет перехвата у ' + name);
    if (this.#ownNote) assert(ear.words.has(this.#ownNote), 'Личная метка не дошла владельцу ' + name);
    assert.equal(assets + ear.answers, http, 'Не все HTTP-ответы перехвачены у ' + name);
    assert.deepEqual(ear.missed, [], 'Нет текста ответа у ' + name);
    assert.deepEqual([...this.problems], [], 'Недоступные сведения у ' + name);
  }
}
