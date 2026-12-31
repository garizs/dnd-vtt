import { expect, it } from 'vitest';
import { firstTry, inOrder, nextTry, type Next } from './seat-tries.ts';

type Reason = 'login' | 'campaign';
/** A whole round: what each key is answered, and what the device ends up with. */
function round(start: Next, answers: Record<string, Reason | 'ok'>) {
  const sent: string[] = [];
  let now = start;
  while (now.send) {
    const key = now.send, answer = answers[key]!;
    sent.push(key);
    if (sent.length > 20) throw Error('goes round in circles');
    if (answer === 'ok') break;
    now = nextTry(now.tries, key, answer);
  }
  return { sent, rest: now.rest, tries: now.tries };
}

it('shows every key once and waits for the campaign of any of them', () => {
  const first = round(firstTry(['A', 'B']), { A: 'campaign', B: 'campaign' });
  expect(first).toEqual({ sent: ['A', 'B'], rest: 'elsewhere', tries: { keys: ['A', 'B'] } });
  // The GM has opened one more campaign: the table says it by itself, about the last key.
  const again = round(nextTry(first.tries, 'B', 'campaign'), { A: 'campaign', B: 'campaign' });
  expect(again).toEqual({ sent: ['A', 'B'], rest: 'elsewhere', tries: { keys: ['A', 'B'] } });
});

it('forgets a dead key and nothing else', () => {
  expect(round(firstTry(['A', 'B']), { A: 'login', B: 'campaign' })).toEqual({ sent: ['A', 'B'], rest: 'elsewhere', tries: { keys: ['B'] } });
  expect(round(firstTry(['A', 'B']), { A: 'campaign', B: 'login' })).toEqual({ sent: ['A', 'B'], rest: 'elsewhere', tries: { keys: ['A'] } });
  expect(round(firstTry(['A']), { A: 'login' })).toEqual({ sent: ['A'], rest: 'guest', tries: { keys: [] } });
  expect(firstTry([])).toEqual({ tries: { keys: [] }, rest: 'guest' });
});

it('goes over to the other campaign with the key of that one', () => {
  expect(round(nextTry({ keys: ['B', 'A'] }, 'B', 'campaign'), { A: 'ok' }).sent).toEqual(['A']);
});

it('does not repeat the only key', () => {
  expect(round(firstTry(['A']), { A: 'campaign' })).toEqual({ sent: ['A'], rest: 'elsewhere', tries: { keys: ['A'] } });
  expect(nextTry({ keys: ['A'] }, 'A', 'campaign')).toEqual({ tries: { keys: ['A'] }, rest: 'elsewhere' });
});

it('opens the last played hero of the campaign, whoever the phone shows', () => {
  // Ivar is played in the second campaign, before that Mira was the last one in the first, and Ivar long ago.
  const keys = inOrder(['ivar2', 'ivar1'], ['ivar2', 'mira1', 'ivar1']);
  expect(keys).toEqual(['ivar2', 'mira1', 'ivar1']);
  const answers = { ivar2: 'campaign', mira1: 'ok', ivar1: 'ok' } as const;
  expect(round(nextTry({ keys, others: ['mira1'] }, 'ivar2', 'campaign'), answers).sent).toEqual(['mira1']);
  expect(round(firstTry(keys, ['mira1']), answers).sent).toEqual(['ivar2', 'mira1']);
  // A key the list has not heard of stays where the seat has it.
  expect(inOrder(['new', 'ivar2'], ['mira1', 'ivar2'])).toEqual(['new', 'mira1', 'ivar2']);
});

it('lets no other hero in instead of a closed place', () => {
  expect(round(firstTry(['ivar', 'mira'], ['mira']), { ivar: 'login', mira: 'ok' })).toMatchObject({ sent: ['ivar'], rest: 'guest' });
});
