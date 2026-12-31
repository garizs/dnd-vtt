import { play } from './battle-play.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Command, type Token } from '@vtt/shared/table/protocol.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { ack, connect, setup } from './table-fixture.ts';

export type Client = Awaited<ReturnType<typeof connect>>;
export type Change = Extract<Command, { type: 'health' }>['change'];
export const token = (client: Client, id = client.view.self!): Token => client.view.tokens.find(t => t.id === id)!;

const stats = { str: 1, dex: 3, con: 1, int: 0, wis: 4, cha: 0 };
const spell = { classId: 'cleric', resourceId: null, fixedSlot: null, ritual: false, ritualOnly: false, concentration: false, feature: null };
export const profile: HeroProfile = {
  version: 1, characterId: 'archer', name: 'Лия', level: 5, ac: 12, speed: 30, initiative: 3,
  hp: { current: 60, max: 60, temp: 0 }, slots: { max: [4, 0, 0, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) },
  pact: null, resources: [{ id: 'reserve', max: 1, used: 0, reset: 'long', unlimited: false }],
  checks: stats, saves: stats, skills: {
    acrobatics: 3, 'animal-handling': 4, arcana: 0, athletics: 1, deception: 0, history: 0,
    insight: 4, intimidation: 0, investigation: 0, medicine: 4, nature: 0, perception: 4,
    performance: 0, persuasion: 0, religion: 0, 'sleight-of-hand': 3, stealth: 3, survival: 4,
  },
  attacksPerAction: 1, concentration: null,
  attacks: [{ id: 'bow', toHit: 9, critFrom: 20, offHand: false, damageType: 'piercing',
    range: { normal: 150, long: 600 }, damage: '1d8+4', magical: true }],
  abilities: [{ id: 'surge#1', key: 'action-surge-1-use', addsAction: true, economy: 'free', perTurn: null, cost: { res: 'reserve', n: 1 } }],
  spells: [{ ...spell, id: 'sacred-flame', level: 0, economy: 'action', attack: null, save: { ability: 'dex', dc: 15 } }],
};

/** The player's copy of the hero, as the sheet sends it along. It needs a profile with an inventory. */
export const copyOf = ({ characterId, name, level }: HeroProfile, nickname: string) => ({ nickname, exportedAt: 100,
  character: JSON.stringify({ v: 1, id: characterId, name, classes: [{ classId: 'cleric', level }] }) });

/** This hero whole from a file, in the place of the present one. */
export const fromFile = (id: string, profile: HeroProfile, more: Partial<Extract<Command, { type: 'heroFile' }>> = {}): Command => ({
  type: 'heroFile', id, way: 'replace', profile, character: copyOf(profile, '').character, books: null, portrait: null, texts: {}, saved: 0, ...more });

/** One hero with a sheet, a second one without, and a goblin beside the first. */
export async function battle({ path, sheet = true, hp = profile.hp, foe = {}, kind = 'goblin', more = {}, nickname, other }: {
  path?: string; sheet?: boolean; hp?: HeroProfile['hp']; foe?: Partial<Extract<Command, { type: 'add' }>>;
  /** Which creature of the SRD, and what the hero's sheet has besides the usual. */
  kind?: string; more?: Partial<HeroProfile>;
  /** The player's nickname: the table keeps a copy of the sheet. */
  nickname?: string;
  /** The sheet of the second hero. */ other?: HeroProfile;
} = {}) {
  const table = await setup(path);
  const { app, gm, player, code } = table;
  for (const t of [...gm.view.tokens]) ack(await gm.send({ type: 'remove', id: t.id }));
  const own = sheet ? { ...profile, ...more, hp } : undefined;
  const login = ack(await player.send({ type: 'join', code, name: profile.name, speed: own?.speed ?? 30, color: colors[0],
    profile: own, source: own && nickname ? copyOf(own, nickname) : undefined }));
  const hero = login.id!;
  if (!sheet) ack(await gm.send({ type: 'health', id: hero, revision: 0, change: { kind: 'set', ...hp } }));
  const guest = await connect(app);
  const guestLogin = ack(await guest.send({ type: 'join', code, name: 'Ивар', speed: other?.speed ?? 30, color: colors[1], profile: other }));
  const friend = guestLogin.id!;
  async function put(id: string, x: number, y: number) {
    const { x: fromX, y: fromY } = token(gm, id);
    if (fromX !== x || fromY !== y) ack(await gm.send({ type: 'move', id, turn: gm.view.turn, relocate: true,
      from: { x: fromX, y: fromY }, at: { x, y } }));
  }
  await put(hero, 2, 4);
  await put(friend, 2, 6);
  const enemy = ack(await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', hidden: false, at: { x: 3, y: 4 }, ...foe })).id!;

  const health = (id: string, change: Change, by: Client = gm, extra: object = {}) => by.send({ type: 'health', id,
    revision: token(gm, id).healthRevision ?? 0, change, ...extra });
  const answer = (choice: string, by: Client = player) => {
    const { id, to } = gm.view.prompts![0]!;
    return by.send({ type: 'answerPrompt', id: to, prompt: id, choice, context: gm.view.locationId });
  };
  return {
    ...table, login, guestLogin, hero, friend, foe: enemy, guest, put, health,
    /** Repeating the current participant is the GM's explicit new turn. */
    turn: async (id: string | null) => ack(await gm.send({ type: 'turn', id })),
    strike: (index = 0, target = hero) => {
      const cards = gm.view.battle?.find(r => r.id === enemy)?.cards.filter(c =>
        c.category === 'creature' && c.aim.kind === 'target' && !c.part?.includes('двумя руками'));
      const item = cards?.[index];
      if (!item) throw Error('Не найдена атака ' + index + ' у ' + enemy);
      return play(gm, enemy, c => c === item, { targets: [target] });
    },
    /** The only open question, answered from the phone unless the GM steps in. */
    answer,
    /** Завершить подготовку хода. Необязательные ответы отклоняем, обязательные даём от лица владельца. */
    settle: async () => {
      const seen = new Set<string>();
      while (gm.view.prompts?.length) {
        const q = gm.view.prompts[0]!;
        const one = q.choices.find(c => c.pass) ?? q.choices.find(c => c.id === 'roll') ?? q.choices[0];
        if (!one || seen.has(q.id) || seen.size >= 100) throw Error(`Не завершён вопрос ${q.label} (${q.kind})`);
        seen.add(q.id);
        ack(await answer(one.id, q.secret ? gm : q.to === hero ? player : q.to === friend ? guest : gm));
      }
    },
    shoot: () => play(player, hero, 'bow', { targets: [enemy] }),
    flame: () => play(player, hero, 'sacred-flame', { targets: [enemy] }),
    surge: () => play(player, hero, 'action-surge-1-use'),
    step: (by: Client = player, extra: object = {}) => {
      const { x, y, actions } = token(gm, hero);
      return by.send({ type: 'move', id: hero, turn: gm.view.turn, from: { x, y }, at: { x: x - 1, y }, ...extra,
        ...(gm.view.turn ? { revision: actions?.revision ?? 0, initiativeRevision: gm.view.initiative!.revision } : {}) });
    },
  };
}
