import type { DamagePart } from '@garizs/dnd-core/combat';
import type { rollDice } from './dice.ts';
import type { StudyPart } from './field.ts';
import type { LogEntry } from './game-log.ts';
import type { Cell } from './protocol.ts';

/** 'sum' stands for a creature's dice outside the GM's screen. The kept face
 * next to the total would give away its bonus. A roll with own dice has every
 * face, or only its total ('physical') and the face of the d20 if it was named. */
export type CombatRoll = (NonNullable<ReturnType<typeof rollDice>> & { by?: 'hand'; /** What has thrown this die anew: «Везение». */ again?: string })
  | { kind: 'physical'; total: number; natural?: number } | { kind: 'fixed' | 'sum'; total: number };

/** A missing amount leaves HP untouched until the GM resolves this target.
 * A known miss or immunity has amount zero. No AC, DC, health or position
 * belongs in a roll. Pending details are for the GM only. */
export type CombatResult = {
  id: string;
  attack?: CombatRoll;
  hit?: boolean;
  critical?: boolean;
  save?: CombatRoll;
  saved?: boolean;
  /** A friend has let the spell in without any save: for the rules the save has failed, and no screen speaks of a failure. */
  agreed?: true;
  damage?: CombatRoll;
  /** Raw rolls only, no private target defenses. */
  damageParts?: DamagePart[];
  healing?: CombatRoll;
  /** The healing roll has given temporary hit points: amount is what was thrown, applied is by how many they have grown. */
  temporary?: true;
  /** PHB 2014 p. 198. The former temporary hit points are no fewer and stay: this many. For the GM and for whoever has thrown for himself. */
  kept?: number;
  /** Final damage or healing after saves and defenses, before temporary HP. */
  amount?: number;
  /** Which part of the amount the caster regains for healing somebody else. 'all': the caster was no target, the row is
   * here for that alone. Without the one who was healed in sight it tells about a creature nobody sees, see combatFor. */
  earned?: number | 'all';
  /** The same damage by type. Its sum is the amount. */
  types?: { type: string; amount: number }[];
  pending?: string;
  /** The owner of this target was asked something and wants to see how it ended. */
  asked?: true;
  /** Why there was a second d20 or an extra die: «Помеха: Отравленный», «+к4 Благословение». GM only. */
  why?: string[];
  /** Effects this roll has spent, by uid. Never leaves the server. */
  uses?: string[];
  /** An ability check outside a blow, and for the first aid whether it has worked. */
  check?: CombatRoll;
  stable?: boolean;
  /** PHB RU, с. 277. Смерть без нанесения урона. */ slain?: true;
  /** Полное лечение без публикации максимума. */ full?: true;
  /** What this roll has opened about the creature that the group did not know. Empty: nothing new. */
  opened?: StudyPart[];
  /** The hero has hidden, or somebody has noticed. */
  hid?: boolean;
  /** The hero has hidden, but not from everybody: some enemy the hero sees has noticed. Of an unseen one that has noticed this says nothing. */
  spotted?: true;
  /** PHB RU, с. 252. «Отражения»: удар достался двойнику, и того больше нет, или мимо и двойника. Для всех: это видно на поле. */ decoy?: 'gone' | 'safe';
  /** Whoever was held has broken free, or is held still. For everybody: the difficulty and passed stay with the GM. */
  freed?: boolean;
  /** Чем кончилось состязание умения: «Щегольство», «Проницательный бой». Для всех, а сложность и броски врага остаются у мастера. */
  won?: boolean;
  /** PHB RU, с. 273. Whether any spell on the target has ended. For everybody. */ dispelled?: boolean;
  /** Back from the dead. */ revived?: true;
  /** The save was a death save: the marks it has brought and what it has ended with. */
  marks?: Pick<NonNullable<LogEntry['death']>, 'ok' | 'fail' | 'end'>;
  /** GM only: the difficulty of a save or of a check the GM has asked for, and whether the check was met. */
  dc?: number;
  passed?: boolean;
  /** GM only: the save was lost, and the creature has chosen to succeed. This many such choices are left today. */
  resisted?: number;
  /** The attacker has left the target alive, unconscious and stable. */
  spared?: true;
  /** What follows the hit: a wolf knocks its prey down. */
  after?: AfterHit;
};
export type AfterHit = Pick<CombatResult, 'save' | 'saved' | 'dc' | 'damage' | 'amount' | 'types' | 'pending' | 'why' | 'resisted'> & {
  prone?: true;
  /** The save has decided whether the concentration holds. Outside the GM's screen only for heroes. */ focus?: true;
  /** GM only, like the same numbers of the strike itself. */
  absorbed?: number; applied?: number;
};

/** Short-lived view. The server selects all recipients and visible targets
 * before publishing. The shared area roll is independent of target count. */
export type CombatEvent = {
  /** GM only, from the active scene, even when another location is being prepared. */
  participants?: { id: string; name: string; hidden?: boolean }[];
  /** GM only. Follow-up outside this instantaneous HP calculation. */
  rider?: string;
  id: string;
  /** Empty when unseen. */
  actor: string;
  /** This screen does not see who has struck, only the struck heroes. The label does not name the action either. */
  unseen?: true;
  label: string;
  /** What to draw it with, when it is not the usual strike of the actor. */
  art?: string;
  /** An opportunity attack, or a place on the field. */
  cause?: 'chase' | 'place' | 'ray' | 'burst' | 'aura';
  /** XGE RU, с. 85. Видна телепортация, но без компонентов наложение нельзя опознать. */
  hiddenJump?: true;
  private?: boolean;
  /** The GM settles by hand what a hero has done. Whoever sees the hero learns who has done what, and nothing else. */
  named?: true;
  /** A hidden roll of the GM for a hero: not even the player of this hero learns of it. */
  secret?: true;
  /** GM only. The answers to one request for a check have the same one. */
  request?: string;
  /** A common damage roll for selected targets cannot stand alone like an area. */
  targeted?: true;
  shared?: CombatRoll;
  sharedParts?: DamagePart[];
  pending?: string;
  /** GM only: absorbed and applied. They reveal temporary and remaining HP. */
  results: (CombatResult & { absorbed?: number; applied?: number })[];
  /** A blow at a cell where the hero saw nobody: where, the dice and whether it has hit. An empty cell and a miss look the same.
   * Outside the GM's screen the results stay empty, so nobody learns who was there. */
  blind?: { at: Cell; /** Сервер сверяет видимость предмета у получателя. */ place?: string } & Omit<CombatResult, 'id'>;
  undone?: boolean;
  /** Something is still being decided. The same event comes again, complete. */
  waiting?: true;
};
