/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Turns a scored profile into graded leans. A strong aspect counts even when
 * the other half of its trait pulls the trait average back to the middle.
 */

import { ASPECTS, ASPECT_KEYS, type AspectKey } from '../mirror/aspects';
import type { AspectProfile, Pole } from '../mirror/scorer';
import type { OceanScores } from '../types';
import { HANDOFF_LIBRARY, type HandoffEntry } from './library';

export type Intensity = 'slight' | 'clear' | 'strong';

export interface Signal {
  key: AspectKey;
  trait: keyof OceanScores;
  pole: Pole;
  intensity: Intensity;
  score: number;
  entry: HandoffEntry;
}

export const RANK: Record<Intensity, number> = { slight: 1, clear: 2, strong: 3 };

/**
 * Clear starts at 25 and 75. On the saved test interviews, 20 points from the
 * middle gave firm rules to about twice as many average people.
 */
function intensityOf(score: number): Intensity | null {
  const distance = Math.abs(score - 50);
  if (distance >= 35) return 'strong';
  if (distance >= 25) return 'clear';
  if (distance > 10) return 'slight';
  return null;
}

/**
 * Every lean, strongest first. Without aspects (presets and older sessions),
 * both halves of a trait take the trait's score.
 */
export function profileSignals(scores: OceanScores, aspects: AspectProfile | null): Signal[] {
  const signals: Signal[] = [];
  for (const key of ASPECT_KEYS) {
    const { trait } = ASPECTS[key];
    const score = aspects ? aspects[key].score : scores[trait];
    let intensity = intensityOf(score);
    // A thin answer never earns a firm rule.
    if (intensity && aspects?.[key].confidence === 'low') intensity = 'slight';
    if (!intensity) continue;
    const pole: Pole = score > 50 ? 'high' : 'low';
    signals.push({ key, trait, pole, intensity, score, entry: HANDOFF_LIBRARY[key][pole] });
  }
  return signals.sort((a, b) => RANK[b.intensity] - RANK[a.intensity] || Math.abs(b.score - 50) - Math.abs(a.score - 50));
}
