export type Initiative = {
  order: string[];
  round: number;
  scores: Record<string, number>;
};

function scoresFor(order: string[], scores: Record<string, number>): Record<string, number> {
  return Object.fromEntries(order.filter(id => Object.hasOwn(scores, id)).map(id => [id, scores[id]!]));
}

// PHB 2014 p. 189. Each participant gets a turn per round. Choosing the
// opener manually and skipping defeated participants are table controls.
export function startInitiative(ids: string[], first: string): Initiative {
  const index = ids.indexOf(first);
  if (index < 0 || new Set(ids).size !== ids.length) {
    throw new RangeError('В очереди инициативы участники не должны повторяться. Первый участник должен быть в очереди.');
  }
  return { order: [...ids.slice(index), ...ids.slice(0, index)], round: 1, scores: {} };
}

type Transition = { initiative: Initiative | null; turn: string | null };

function nextParticipant(sequence: string[], index: number, eligible: (id: string) => boolean) {
  for (let offset = 1; offset <= sequence.length; offset++) {
    const next = index + offset;
    const turn = sequence[next % sequence.length]!;
    if (eligible(turn)) return { turn, wrapped: next >= sequence.length };
  }
  return null;
}

/** Skipped participants keep their positions and scores; no eligible participant ends initiative. */
// Keep the original non-null result type for callers that do not skip participants.
export function advanceInitiative(state: Initiative, active: string): { initiative: Initiative; turn: string };
export function advanceInitiative(state: Initiative, active: string, skipped?: ReadonlySet<string>): Transition;
export function advanceInitiative(state: Initiative, active: string, skipped?: ReadonlySet<string>): Transition {
  const index = state.order.indexOf(active);
  if (index < 0) throw new RangeError('Текущий участник должен быть в очереди инициативы.');
  const next = nextParticipant(state.order, index, id => !skipped?.has(id));
  if (!next) return { initiative: null, turn: null };
  return {
    initiative: {
      order: [...state.order],
      round: state.round + (next.wrapped ? 1 : 0),
      scores: scoresFor(state.order, state.scores),
    },
    turn: next.turn,
  };
}

/** Remove hidden/deleted ids and append new ones; only an absent or skipped active turn advances. */
export function reconcileInitiative(
  state: Initiative,
  active: string,
  visibleIds: string[],
  skipped?: ReadonlySet<string>,
): Transition {
  const visible = new Set(visibleIds);
  const previous = new Set(state.order);
  const additions = [...visible].filter(id => !previous.has(id));
  const order = [...state.order.filter(id => visible.has(id)), ...additions];
  const eligible = (id: string) => visible.has(id) && !skipped?.has(id);
  if (!order.some(eligible)) return { initiative: null, turn: null };

  let turn = active;
  let round = state.round;
  if (!order.includes(active) || skipped?.has(active)) {
    // Include additions before searching: they enter at the end of this round.
    const sequence = [...state.order, ...additions];
    const index = sequence.indexOf(active);
    if (index < 0) {
      // A stale active id has no known position from which to count a round boundary.
      turn = order.find(eligible)!;
    } else {
      const next = nextParticipant(sequence, index, eligible)!;
      turn = next.turn;
      if (next.wrapped) round++;
    }
  }
  return { initiative: { order, round, scores: scoresFor(order, state.scores) }, turn };
}

/** The editor bounds scores to ±999. The active id lives separately in scene.turn. */
export function editInitiative(
  state: Initiative,
  order: string[],
  scores: Record<string, number>,
): Initiative | null {
  const participants = new Set(state.order);
  if (order.length !== state.order.length || new Set(order).size !== order.length
    || !order.every(id => participants.has(id))) return null;
  if (!Object.entries(scores).every(([id, score]) => participants.has(id)
    && Number.isInteger(score) && score >= -999 && score <= 999)) return null;
  return { order: [...order], round: state.round, scores: scoresFor(order, scores) };
}

/** PHB 2014 p. 189. Scores descend. Preserve the table's order for ties and put missing scores last. */
export function sortInitiative(order: string[], scores: Record<string, number>): string[] {
  return [...order].sort((a, b) => {
    const aScored = Object.hasOwn(scores, a);
    const bScored = Object.hasOwn(scores, b);
    if (aScored !== bScored) return aScored ? -1 : 1;
    return aScored ? scores[b]! - scores[a]! : 0;
  });
}
