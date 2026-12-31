import { Check, Dices, ShieldCheck, X } from 'lucide-react';
import type { Choice, Prompt } from '../../../shared/src/table/prompts.ts';
import type { View } from '../../../shared/src/table/protocol.ts';
import { testId } from '../../../shared/src/table/test-ids.ts';
import type { Send } from './connection.ts';
import { damageName } from './damage-type.ts';
import { msg } from './i18n.ts';
import { besides, refusal, saves, spoken } from './prompt-words.ts';
import './prompts.css';

const signed = (n: number) => (n < 0 ? '−' : '+') + Math.abs(n);

/** The dice to be thrown, with everything that will be added. */
export function dice({ plan }: Prompt) {
  const group = plan?.groups[0];
  if (!plan || !group) return '';
  if (plan.kind === 'damage') return plan.groups.map(({ dice, flat, type }) => {
    const sides = [...new Set(dice.map(({ d }) => d))].map(d => dice.filter(die => die.d === d).length + msg('к') + d);
    return [sides.join(' + '), flat ? signed(flat) : '', type && damageName(type).toLowerCase()].filter(Boolean).join(' ');
  }).join(' + ') + (plan.crit ? msg(' · Крит') : '');
  return [msg('к20'), ...besides(plan).map(die => (die.negative ? '−' : '+') + msg('к') + die.d), group.flat ? signed(group.flat) : '']
    .filter(Boolean).join(' ') + (plan.mode === 'normal' ? '' : plan.mode === 'advantage' ? msg(' · Преимущество') : msg(' · Помеха'));
}

/** The same price in words, for a button without drawings. */
export function price({ slot, pay }: Choice) {
  return [slot !== undefined && (slot === 'pact' ? msg('ячейка договора') : msg`ячейка ${slot}`), pay && pay.n + ' ' + pay.name].filter(Boolean).join(' · ');
}

/** An ability check has an ability too, and the title already says which skill it is. */
const tests = ['check', 'study'];
/** What is at stake, the same words for the player and for the GM. */
export function Stake({ prompt }: { prompt: Prompt }) {
  const { strike, ability, choices, plan } = prompt;
  if (!strike && !ability && !plan) return null;
  if (!strike) return <p>{ability && !tests.includes(prompt.kind) && <strong>{saves[ability]}</strong>}<span>{dice(prompt)}</span></p>;
  const better = Math.max(...choices.map(c => c.armor ?? 0));
  const helps = !strike.critical && (strike.total ?? 0) < better;
  return <p className="prompt-strike">
    <strong data-testid={testId('prompt-stake')}>{strike.critical ? msg('Крит') : strike.total} ▸ {strike.armor}{better > strike.armor && ' → ' + better}</strong>
    <span>{helps ? msg('С ответом мимо')
      : msg('Всё равно попадёт')}</span>
  </p>;
}

type Props = { view: View; send: Send; disabled: boolean };
export function Choices({ prompt, view, send, disabled }: Props & { prompt: Prompt }) {
  return <div className="prompt-choices">
    {prompt.choices.map(choice => <button type="button" key={choice.id} disabled={disabled} data-testid={testId(choice.pass ? 'prompt-pass' : 'prompt-choice')}
      className={choice.pass ? 'plain' : 'primary'}
      onClick={() => send({ type: 'answerPrompt', id: prompt.to, prompt: prompt.id, choice: choice.id })}>
      {choice.pass ? <X /> : prompt.plan ? <Dices /> : prompt.strike ? <ShieldCheck /> : <Check />}
      <span>{choice.pass ? choice.label ?? refusal(prompt) : spoken(choice, view.tokens, msg('Бросить'))}
        {price(choice) && <small>{price(choice)}</small>}</span>
    </button>)}
  </div>;
}
