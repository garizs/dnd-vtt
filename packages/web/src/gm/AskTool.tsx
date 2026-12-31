import { skills } from '@garizs/dnd-core/data/skills';
import { AskCheck } from '@garizs/dnd-ui/table/GmPanels';
import type { Skill } from '@garizs/dnd-core/mechanic';
import type { Command, Token, View } from '@vtt/shared/table/protocol.ts';
import { faceOf } from '../table/battle-model.ts';
import { msg } from '../table/i18n.ts';
import { abilityNames } from './decisions.ts';
import type { Part } from './GmTurn.tsx';
import { offStage, type GmTool, type ToolPart } from './tool.ts';
import './gm-panels.css';

/** Whoever can be asked: all the heroes on the scene, a fallen one too. */
const heroesOf = ({ tokens }: View): Token[] => tokens.filter(t => t.kind === 'hero' && !t.away);
const list = Object.keys(abilityNames).flatMap(group => Object.entries(skills)
  .filter(([, { ability }]) => ability === group).map(([id, { name }]) => ({ id, name, group: abilityNames[group]! })));
export const askCommand = ({ heroes, skill, dc, secret }: { heroes: string[]; skill: string; dc: number | null; secret: boolean }): Command =>
  ({ type: 'askCheck', ids: heroes, skill: skill as Skill, dc, secret });

function AskPanel({ view, images, send, disabled, say, onClose }: Part & { say?(text: string): void; onClose(): void }) {
  return <AskCheck heroes={heroesOf(view).map(t => faceOf(t, images))} skills={list} onClose={onClose}
    onAsk={ask => { if (disabled) say?.(msg('Ждём ответа')); else send(askCommand(ask)); }} />;
}

/** A check asked of the players. Two presses from the rail: the tool and the skill. */
export function useAsk({ view, images, send, disabled, say, drop }: ToolPart): GmTool | undefined {
  if (!heroesOf(view).length) return;
  return { id: 'ask', sign: 'ask', name: msg('Проверка'), blocked: offStage(view), panel: <AskPanel {...{ view, images, send, disabled, say }} onClose={() => drop?.()} /> };
}
