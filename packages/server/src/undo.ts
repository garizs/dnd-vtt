import { randomUUID } from 'node:crypto';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import type { Campaign } from './locations.ts';

// Keep an immutable reference to the campaign before the last accepted GM edit.
// Never restore credentials, undo a roll, or rewind across another participant's write.
export type Undo = { before: Campaign; ticket: NonNullable<View['undo']>; outcome?: CombatEvent };
const edits = {
  inspiration: 'изменение Вдохновения',
  figure: 'размер, сторону и поворот миниатюры',
  reveal: 'настройки карточки противника',
  terrain: 'изменение преград или правил движения',
  lighting: 'освещение и зрение героев',
  camera: 'ракурс ТВ',
  delay: 'задержку хода', finishInitiative: 'завершение сбора инициативы',
  mark: 'изменение метки', group: 'изменение группы',
  fog: 'изменение тумана',
  area: 'область', resolveCast: 'решение по заклинанию', action: 'ресурсы хода', slots: 'ячейки', health: 'изменение хитов',
  turn: 'управление боем', advance: 'переход хода', initiative: 'очередь',
  move: 'перемещение', resolveMove: 'решение о реакциях', defeat: 'отметку поражения',
  opportunities: 'настройку реакций', map: 'смену карты', calibrate: 'настройку карты', hide: 'видимость',
  add: 'добавление мобов', addHero: 'добавление героя', edit: 'правку участника',
  remove: 'удаление участника', createScene: 'создание локации', updateScene: 'правку локации',
  copyScene: 'копирование локации', reorderScene: 'перестановку локаций',
  deleteScene: 'удаление локации', showScene: 'переход на другую локацию',
} satisfies Partial<Record<Command['type'], string>>;

export function rememberEdit(before: Campaign, cmd: Command): Undo | undefined {
  if (!Object.hasOwn(edits, cmd.type)) return;
  if (cmd.type === 'remove' && Object.values(before.owners).includes(cmd.id)) return;
  return { before, ticket: {
    id: randomUUID(), label: edits[cmd.type as keyof typeof edits],
    healthTarget: cmd.type === 'health' ? cmd.id : undefined,
  } };
}

// A late command sent against the old state must not suddenly become valid again.
// Only advance affected revisions. Bumping unrelated counters could signal edits
// to a hidden creature to a phone that shouldn't receive any update at all.
export function restoreEdit(current: Campaign, undo: Undo): Campaign {
  const restored = structuredClone(undo.before);
  restored.owners = { ...current.owners };
  for (const [id, binding] of Object.entries(restored.sheets ?? {})) {
    const after = current.sheets?.[id];
    if (after && binding.revision !== after.revision) binding.revision = Math.max(binding.revision, after.revision) + 1;
  }
  for (const scene of restored.scenes) {
    const now = current.scenes.find(s => s.id === scene.id);
    const call = scene.initiativeCall;
    if (call && (call.id !== now?.initiativeCall?.id || call.revision !== now.initiativeCall.revision)) {
      call.revision = Math.max(call.revision, now?.initiativeCall?.revision ?? 0) + 1;
      call.id = randomUUID();
    }
    if (scene.pendingMove && scene.pendingMove.request !== now?.pendingMove?.request) {
      scene.pendingMove.request = randomUUID();
    }
    for (const field of ['revision', 'areaRevision', 'mapRevision', 'fogRevision', 'markRevision', 'cameraRevision', 'terrainRevision', 'lightingRevision'] as const) {
      if (!now || scene[field] !== now[field]) scene[field] = Math.max(scene[field] ?? 0, now?.[field] ?? 0) + 1;
    }
    for (const token of scene.tokens) {
      const after = now?.tokens.find(t => t.id === token.id);
      if (!after) {
        if (token.figureRevision != null) token.figureRevision++;
        if (token.kind === 'mob' && token.revealRevision != null) token.revealRevision++;
        if (token.kind === 'mob' || now) token.healthRevision = (token.healthRevision ?? 0) + 1;
        if (token.kind === 'hero' && now) {
          token.inspirationRevision = (token.inspirationRevision ?? 0) + 1;
          token.slots = { revision: (token.slots?.revision ?? 0) + 1, levels: token.slots?.levels ?? [] };
        }
        if (scene.turn) token.actions = { ...actionsOf(token), revision: actionsOf(token).revision + 1 };
        continue;
      }
      if (token.figureRevision !== after.figureRevision) {
        token.figureRevision = Math.max(token.figureRevision ?? 0, after.figureRevision ?? 0) + 1;
      }
      if (token.revealRevision !== after.revealRevision) {
        token.revealRevision = Math.max(token.revealRevision ?? 0, after.revealRevision ?? 0) + 1;
      }
      if (token.healthRevision !== after.healthRevision) {
        token.healthRevision = Math.max(token.healthRevision ?? 0, after.healthRevision ?? 0) + 1;
      }
      if (token.inspirationRevision !== after.inspirationRevision) {
        token.inspirationRevision = Math.max(token.inspirationRevision ?? 0, after.inspirationRevision ?? 0) + 1;
      }
      if (token.slots?.revision !== after.slots?.revision) {
        const revision = Math.max(token.slots?.revision ?? 0, after.slots?.revision ?? 0) + 1;
        token.slots = { revision, levels: token.slots?.levels ?? [] };
      }
      if (scene.turn && token.actions?.revision !== after.actions?.revision) {
        const revision = Math.max(actionsOf(token).revision, actionsOf(after).revision) + 1;
        token.actions = { ...actionsOf(token), revision };
      }
    }
  }
  return restored;
}
