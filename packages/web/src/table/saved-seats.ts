import type { Admission } from '../../../shared/src/table/protocol.ts';
import { loadPlayerSeat, playerSeatKey, savePlayerSeat } from './player-seat.ts';

// Only the local game's origin has this index. A new address or browser
// starts empty and has to be confirmed in person by the GM.
const index = 'sheet.return.v1';
const secret = (record: string) => index + '.' + record;
type SavedSeat = Pick<Admission, 'nickname' | 'characterId' | 'name' | 'campaign'> & { hero: string; record: string };
const normalize = (value: string) => value.trim().normalize('NFKC').toLowerCase();

export function savedSeats(nickname?: string): SavedSeat[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(index) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(row => row && typeof row.record === 'string' && typeof row.hero === 'string' && typeof row.name === 'string'
      && typeof row.characterId === 'string' && typeof row.nickname === 'string' && typeof row.campaign === 'string'
      && (!nickname || normalize(nickname) === normalize(row.nickname)));
  } catch { return []; }
}

export function saveAdmission(hero: string, key: string, admission: Admission) {
  const { nickname, characterId, transferId, name, campaign } = admission;
  const record = admission.campaignId + '.' + hero;
  const rows = savedSeats().filter(row => row.record !== record);
  rows.unshift({ record, hero, nickname, characterId, name, campaign });
  try { localStorage.setItem(index, JSON.stringify(rows)); } catch { /* Return via the GM. */ }
  void savePlayerSeat(secret(record), key);
  if (admission.character) {
    void savePlayerSeat(playerSeatKey(transferId ? characterId + '/' + transferId : characterId), key);
  }
}

export async function proofFor(row: SavedSeat) {
  const key = await loadPlayerSeat(secret(row.record));
  return key ? { key, hero: row.hero, characterId: row.characterId } : undefined;
}
