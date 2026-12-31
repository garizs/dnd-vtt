import { settled } from './campaigns.ts';
import type { SaveAct } from './desk.ts';
import { clockOf } from './battle-flags.ts';
import type { Binding } from './fields.ts';
import { assetsIn } from './game-log.ts';
import { restoreHero } from './heroes.ts';
import { currentScene, type Campaign } from './locations.ts';
import { openSave, saveWord } from './save-return.ts';
import { answer, anotherGame, wait } from './saves-api.ts';
import type { Reason } from './stage.ts';

const absent = 'Этого героя сейчас нет в игре. Отдельно возвращают только того, кто за столом';
const sheetless = 'У этого героя нет листа, вернуть его отдельно нельзя';
const unwritten = 'Возврат не записался, герой остался прежним. Проверьте место на диске';
const crowded = 'На карте не хватает места для всех героев. Освободите клетку и повторите';

function whyNot(reason: Reason, name: string): string {
  switch (reason) {
    case 'answer': return name + ' сейчас в незаконченном действии. Дождитесь ответа';
    case 'invalid': return name + ': в этом сохранении лист неполный, вернуть его отдельно нельзя';
    case 'fit': case 'full': return crowded;
    default: return name + ': герой только что изменился. Повторите';
  }
}

/** The hero of this sheet in a save. He may have had another figure then. */
function heroIn(campaign: Campaign, { id, characterId }: { id: string; characterId: string }) {
  const same = ([, { profile }]: [string, Binding]) => profile.characterId === characterId;
  const rows = Object.entries(campaign.sheets ?? {}).filter(same), [of, binding] = rows.find(([other]) => other === id) ?? rows[0] ?? [];
  const token = currentScene(campaign).tokens.find(t => t.id === of);
  return binding && token && { binding, token };
}

/** One hero out of a save, the rest of the game stays. */
export const saveHero: SaveAct<'hero'> = async (desk, { game: meant, id, hero }) => {
  const game = desk.game(), figure = () => currentScene(desk.state()).tokens.find(t => t.id === hero && t.kind === 'hero');
  if (!figure()) return { message: absent };
  const known = desk.state().sheets?.[hero];
  if (!known) return { message: sheetless };
  const save = await openSave(desk, game, id);
  if ('message' in save) return save;
  const then = settled(save.state, game.maps), old = heroIn(then, { id: hero, characterId: known.profile.characterId });
  const has = assetsIn(game.db), lost = (hash?: string | null) => !!hash && !has({ id: hash, kind: 'image' });
  if (old && !id.startsWith('s:') && (lost(old.token.portrait) || lost(old.binding.saved?.books))) {
    const { warning } = await game.points!.run({ kind: 'assets', id, file: game.points!.file });
    if (warning) return { message: warning };
  }
  // The table has not been waiting for the disk.
  if (desk.returning) return { message: wait };
  if (desk.game() !== game) return { message: anotherGame };
  const now = figure();
  if (!now) return { message: absent };
  if (!old) return { message: now.name + ': в этом сохранении листа этого героя ещё нет' };
  const { binding, token } = old, shown = currentScene(then), extra: string[] = [];
  // Nowhere any more. The present portrait is better than none.
  if (lost(token.portrait)) {
    token.portrait = now.portrait;
    extra.push('Портрет остался нынешний: прежнего больше нет');
  }
  if (lost(binding.saved?.books)) {
    delete binding.saved!.books;
    extra.push('Данных книг героя в сохранении нет');
  }
  try {
    const reason = desk.act('heroBack', hero, (draft, _scene, notes) => {
      notes.push(`${now.name}: лист от ${saveWord(save)}`, ...extra);
      return restoreHero(draft, hero, { binding, token, scene: then.activeId, engine: shown.engine, clock: clockOf(then, shown) });
    });
    return reason ? { message: whyNot(reason, now.name) } : answer(desk, meant);
  } catch (error) {
    console.error(error);
    return { message: unwritten };
  }
};
