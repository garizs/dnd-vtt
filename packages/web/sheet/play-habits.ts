import { useState } from 'react';

/** Habits of this phone. main: hero → the action kept in the corner. chosen: spell → the type of damage taken last. */
type Habits = { left?: boolean; main?: Record<string, string>; chosen?: Record<string, string> };
const storage = 'dnd.play.v1';
export function useHabits() {
  const [habits, set] = useState<Habits>(() => {
    try { return JSON.parse(localStorage.getItem(storage) ?? '{}') ?? {}; } catch { return {}; }
  });
  function keep(more: Habits) {
    const next = { ...habits, ...more };
    set(next);
    try { localStorage.setItem(storage, JSON.stringify(next)); } catch { /* This session only. */ }
  }
  return [habits, keep] as const;
}
