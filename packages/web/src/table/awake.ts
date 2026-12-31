/** Who keeps the screen of the phone on. Only rules live here, the browser itself is asked in PlayerSignals.tsx. */
export type Hold =
  /** The browser's own lock. It exists only at a protected address. */
  | 'native'
  /** At a plain address a playing video does the same. */
  | 'video'
  /** The video may start, but only from a finger. */
  | 'touch'
  | 'off';

export function holdPlan({ options, fight, visible, native, touched, failed }: {
  options: { wake: boolean };
  /** The view has an initiative or is still collecting it, even if it is the last one before the connection was lost. */
  fight: boolean;
  visible: boolean;
  /** The browser has its own lock here. */
  native: boolean;
  /** A finger has already allowed the page to play sound. */
  touched: boolean;
  /** The video has been refused for good. */
  failed: boolean;
}): Hold {
  if (!options.wake || !visible) return 'off';
  if (native) return 'native';
  if (!fight || failed) return 'off';
  return touched ? 'video' : 'touch';
}

/** The shortest time after which Android puts an untouched screen out. */
const idle = 15_000;

/** The page has left the screen in a fight. Was it the phone that went dark although the screen was meant to be held?
 * Before the first touch nothing was promised, and under the browser's own lock only the player's hand can do it. */
export function wentDark({ plan, refused, still }: { plan: Hold; refused: boolean; still: number }): boolean {
  return still >= idle && (plan === 'video' || plan === 'native' && refused);
}

/** The browser did not let the video play. Only a refusal to a real tap is final. */
export function refusal(name: string, tapped: boolean): 'failed' | 'touch' | 'stopped' {
  // The page itself has stopped the video before it could begin.
  if (name === 'AbortError') return 'stopped';
  return name === 'NotAllowedError' && !tapped ? 'touch' : 'failed';
}
