import type { Admission } from '../../../shared/src/table/protocol.ts';
import { addPlayerSeat, playerSeatKey } from './player-seat.ts';

// Under which nicknames this browser has played, the last one first: only to spare the typing. No keys here.
const index = 'sheet.return.v1';
type SavedSeat = Pick<Admission, 'nickname' | 'characterId' | 'name' | 'campaign'> & { hero: string; record: string };

export function savedSeats(): SavedSeat[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(index) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(row => row && typeof row.record === 'string' && typeof row.hero === 'string' && typeof row.name === 'string'
      && typeof row.characterId === 'string' && typeof row.nickname === 'string' && typeof row.campaign === 'string');
  } catch { return []; }
}

function write(rows: SavedSeat[]) {
  try { localStorage.setItem(index, JSON.stringify(rows)); } catch { /* The nickname is typed again. */ }
}

/** The player has gone over to another hero of the same campaign without a new entry. The former one is still opened
 * by the same nickname. from, hero: their numbers at the table. */
export function followSeat(from: string, { hero, characterId, name }: Pick<SavedSeat, 'hero' | 'characterId' | 'name'>) {
  const rows = savedSeats(), was = rows.find(row => row.hero === from);
  if (!was) return;
  const record = was.record.slice(0, -from.length) + hero;
  write([{ ...was, record, hero, characterId, name }, ...rows.filter(row => row.record !== record)]);
}

export function saveAdmission(hero: string, key: string, admission: Admission) {
  const { nickname, characterId, transferId, name, campaign } = admission;
  const record = admission.campaignId + '.' + hero;
  const rows = savedSeats().filter(row => row.record !== record);
  write([{ record, hero, nickname, characterId, name, campaign }, ...rows]);
  // The hero may sit in several campaigns, and a new place does not take away the former ones.
  void addPlayerSeat(playerSeatKey(transferId ? characterId + '/' + transferId : characterId), key);
}
