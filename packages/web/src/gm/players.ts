import type { FaceView } from '@garizs/dnd-ui/table/model';
import { coord, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { faceOf, type Pictures } from '../table/battle-model.ts';
import { msg } from '../table/i18n.ts';
import { ru } from '../table/ru.ts';

/* Who sits at the table, as the window «Игроки» shows it. What each press changes is decided by the server. */

type Card = NonNullable<View['heroCards']>[string];
export type PlayerRow = {
  id: string; face: FaceView; nick?: string;
  /** Who leads the hero: the GM, a phone on the line or a phone that is gone. */
  seat: 'gm' | 'online' | 'offline';
  online: boolean;
  /** Put aside by the GM. The phone may be on the line all the same. */
  aside: boolean;
  /** «Нет связи», «Ведёт мастер». */
  state: string;
  /** Drawn beside the state while the state is about the phone. */
  sign?: 'phone' | 'offline';
  /** «Лист» or «Быстрый герой». */
  origin: string;
  /** Absent when the state has already said it. */
  place?: string;
  /** Whoever has the seat now. A question of the GM is about this player only. */
  holder: string;
  home: boolean; reseat: boolean; close: boolean;
  purse?: { money: NonNullable<Card['money']>; revision: number };
};

const place = (hero: Token) => hero.away ? ru.offMap : coord(hero);
const byPhone = (view: View, id: string) => !view.gmHeroes?.includes(id);
const heroes = (view: View) => view.tokens.filter(t => t.kind === 'hero');

/** Heroes a phone may be moved to. A nickname keeps the hero for its player, with a phone or without one. */
export const vacantOf = (view: View): { id: string; label: string }[] =>
  heroes(view).filter(({ id }) => !byPhone(view, id) && !view.lobby?.nicknames?.[id] && !view.lobby?.sheetHeroes.includes(id))
    .map(hero => ({ id: hero.id, label: hero.name + ' · ' + place(hero) }));

export function playerRows(view: View, images: Pictures): PlayerRow[] {
  const free = vacantOf(view).length > 0;
  return heroes(view).map((hero): PlayerRow => {
    const { id } = hero, nick = view.lobby?.nicknames?.[id], phone = byPhone(view, id), online = !!view.online?.includes(id);
    const aside = !!view.aside?.includes(id), sheet = !!view.lobby?.sheetHeroes.includes(id), { money, revision, home } = view.heroCards?.[id] ?? {};
    const gone = aside && !online;
    return {
      id, face: faceOf(hero, images), ...(nick && { nick }), seat: !phone ? 'gm' : online ? 'online' : 'offline', online, aside,
      state: gone ? ru.aside : !phone ? msg('Ведёте вы') : online ? msg('На связи') : msg('Нет связи'),
      ...(phone && !gone && { sign: online ? 'phone' : 'offline' }),
      origin: sheet ? msg('Лист') : msg('Быстрый герой'), ...(!gone && { place: aside ? ru.aside : place(hero) }),
      holder: (phone ? 'phone ' : 'gm ') + (nick ?? ''),
      home: !!home, reseat: !sheet && online && free, close: phone || !!nick,
      ...(money && revision != null && { purse: { money, revision } }),
    };
  });
}

/** holder: who had the seat when the GM opened the question. */
export type Question = { kind: 'gold' | 'reseat' | 'revoke'; id: string; holder: string; hero?: string };
/** The question as it stands now. It belongs to the player who had the seat and never comes back for the next one. */
export function stillAsked(question: Question | undefined, view: View, rows: readonly PlayerRow[]): Question | undefined {
  const row = question && rows.find(({ id }) => id === question.id);
  // Gold goes to the hero, whoever leads it.
  if (!row || (question.kind === 'gold' ? !row.purse : row.holder !== question.holder)) return undefined;
  return question.hero && !vacantOf(view).some(({ id }) => id === question.hero) ? { ...question, hero: undefined } : question;
}

const richest = 1_000_000_000;
/** What the typed sum does. gp is absent while there is nothing to give. */
export function goldOf(text: string, purse: number): { gp?: number; note: string } {
  const gp = Number(text), total = purse + gp;
  if (!/^\d{0,10}$/.test(text) || total > richest) return { note: msg('Нужно целое число монет. Проверьте сумму.') };
  return { ...(gp && { gp }), note: msg`После выдачи у героя будет ${total} зм` };
}
