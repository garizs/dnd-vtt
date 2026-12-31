import { repairing, type SaveAct } from './desk.ts';
import { rebuild, SaveError } from './rebuild.ts';
import { wait } from './saves-api.ts';

const busy = 'Файл кампании сейчас не открывается. Он не тронут. Попробуйте ещё раз.';
const opened = 'Эта кампания открыта, чинить её не нужно.';

/** Another campaign whose file is broken, put together again out of its save and opened. The game on the table goes on meanwhile. */
export const saveRepair: SaveAct<'repair'> = async (desk, { of, id }) => {
  if (!desk.list().some(game => game.id === of)) return { message: 'Этой кампании в списке нет.' };
  if (desk.game().id === of) return { message: opened };
  // The file with the list of campaigns is in use as long as the table works.
  if (of === 'home') return { message: 'Эту кампанию нельзя починить, пока стол работает. Запустите программу заново.' };
  /** The table goes on before the file is read, and somebody else may have opened the campaign by then. */
  const open = async () => {
    try { await desk.select(of); }
    catch (error) { if (desk.game().id !== of) throw error; }
  };
  // Pressed twice, or on a page left open since: a good file must not give way to its copy.
  try {
    await open();
    return { opened: of };
  } catch (error) {
    // A return has begun, and the file is not to blame.
    if (desk.returning) return { message: wait };
    // Only a file known to be broken or lost is replaced. Another program may be holding a good one.
    const trouble = error instanceof SaveError ? error.trouble : undefined;
    if (trouble?.game !== of || trouble.kind !== 'damaged' && trouble.kind !== 'missing') {
      return { message: trouble?.message ?? ((error as Error).message === repairing ? repairing : busy) };
    }
  }
  try { await desk.mend(of, () => rebuild(desk.file, of, id)); }
  catch (error) { return { message: 'Не удалось собрать копию. ' + (error as Error).message }; }
  try { if (desk.game().id !== of) await open(); }
  catch {
    return { message: desk.returning ? 'Кампания починена. Откройте её, когда закончится возврат.'
      : 'Кампания собрана из копии, но не открылась. Выберите более раннюю копию.' };
  }
  return { opened: of };
};
