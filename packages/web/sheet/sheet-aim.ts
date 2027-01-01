import { no } from '@garizs/dnd-core/refusals';
import { msg } from '../src/table/i18n.ts';

/** Бросок вручную. На карту выходим только за номером цели. */
export interface SheetAim { title: string; pick(target: string): void }
export type Aiming = { no: number; state: 'on' | 'back' | 'done'; location?: string; what: SheetAim };
export const lapsed = msg(no.stale);
