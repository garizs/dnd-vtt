import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { msg } from '../table/i18n.ts';

/** Who strikes at whoever leaves the reach: PHB 2014 p. 195, the switch is one for the whole campaign. */
export type Chase = 'table' | 'gm' | 'off';
export const chases: { value: Chase; label: string }[] = [{ value: 'table', label: msg('Бьют сами') }, { value: 'gm', label: msg('Решаю я') }, { value: 'off', label: msg('Без них') }];
export const chaseOf = ({ opportunities, chaseBy }: View): Chase => opportunities === false ? 'off' : chaseBy ?? 'table';
export const chaseCommand = (by: Chase): Command => by === 'off' ? { type: 'opportunities', enabled: false } : { type: 'opportunities', enabled: true, by };
