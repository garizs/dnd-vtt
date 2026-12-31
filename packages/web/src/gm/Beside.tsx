import type { Spot } from '@garizs/dnd-ui/play';
import { useEffect, useReducer, type ReactNode, type RefObject } from 'react';
import type { StageHandle } from '../table/BattleField.tsx';

/** Keeps something beside a point of the map. The camera moves outside React and tells about it by «scroll». */
export function Beside({ stage, at, children }: { stage: RefObject<StageHandle | null>; at: Spot; children(place: { x: number; y: number }): ReactNode }) {
  const [, moved] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const listen = ({ target }: Event) => { if (target instanceof Element && target.classList.contains('bf-stage')) moved(); };
    document.addEventListener('scroll', listen, true);
    return () => document.removeEventListener('scroll', listen, true);
  }, []);
  const place = stage.current?.place(at);
  return place ? children(place) : null;
}
