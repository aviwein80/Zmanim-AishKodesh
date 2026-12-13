import type { SkyAnchors } from './zmanim';

/**
 * Time-of-day sky phase for the auto theme, from the day's own zmanim:
 *   dawn      Alot → Netz        (soft rose-gold)
 *   morning   Netz → Chatzot     (crisp parchment)
 *   afternoon Chatzot → Plag     (sunlit cream)
 *   golden    Plag → Tzeit       (sunset amber)
 *   night     Tzeit → Alot       (deep twilight navy)
 */
export type SkyPhase = 'dawn' | 'morning' | 'afternoon' | 'golden' | 'night';

export const SKY_PHASES: readonly SkyPhase[] = ['dawn', 'morning', 'afternoon', 'golden', 'night'];

/** Pure. `a` holds the displayed (minute-rounded) times, so phases flip exactly with the list. */
export function skyPhase(now: number, a: SkyAnchors): SkyPhase {
  if (!(now >= a.alot) || now >= a.tzeit) return 'night';
  if (now < a.netz) return 'dawn';
  if (now < a.chatzot) return 'morning';
  if (now < a.plag) return 'afternoon';
  return 'golden';
}

/** Light or dark base palette under each phase. */
export function phaseTheme(phase: SkyPhase): 'light' | 'dark' {
  return phase === 'night' ? 'dark' : 'light';
}
