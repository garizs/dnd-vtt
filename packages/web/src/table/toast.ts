import { useEffect, useState } from 'react';

/** A short word that goes away by itself. The same text is shown again. */
export function useToast() {
  const [toast, show] = useState<{ text: string }>();
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => show(undefined), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);
  return [toast?.text ?? null, (text: string) => show({ text })] as const;
}

/** Draws the eye for a moment to what is on the screen already, again after every call. */
export function useNudge() {
  const [calls, count] = useState(0);
  useEffect(() => {
    if (!calls) return;
    const timer = window.setTimeout(() => count(0), 400);
    return () => window.clearTimeout(timer);
  }, [calls]);
  return [calls > 0, () => count(n => n + 1)] as const;
}

/** What has lasted for some time already. Shorter than that, it would only flash. */
export function useLasting(on: boolean, ms = 700) {
  const [lasting, settle] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = window.setTimeout(() => settle(true), ms);
    return () => { window.clearTimeout(timer); settle(false); };
  }, [on, ms]);
  return on && lasting;
}
