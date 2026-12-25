/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The ten aspects under the Big Five (DeYoung, Quilty & Peterson, 2007) and
 * the behavior each score level describes.
 */

import type { OceanScores } from '../types';

export const ASPECT_KEYS = [
  'intellect',
  'imagination',
  'industriousness',
  'orderliness',
  'enthusiasm',
  'assertiveness',
  'compassion',
  'politeness',
  'withdrawal',
  'volatility',
] as const;

export type AspectKey = (typeof ASPECT_KEYS)[number];

export interface AspectDefinition {
  trait: keyof OceanScores;
  label: string;
  meaning: string;
  /** What a scenario must make the person reveal. */
  probe: string;
  /** Observable behavior at each of ANCHOR_SCORES. */
  anchors: readonly [string, string, string, string, string];
}

/**
 * None of these sits on 30 or 70, where directives switch on. Models return
 * anchor values far more often than the numbers between them, so an anchor on
 * a cut-off would leave a clear trait just short of it.
 */
export const ANCHOR_SCORES = [10, 25, 50, 75, 90] as const;

export const ASPECTS: Record<AspectKey, AspectDefinition> = {
  intellect: {
    trait: 'openness',
    label: 'Intellect',
    meaning: 'interest in ideas, abstraction and complex problems',
    probe: 'whether they dig into the underlying idea or go straight to what is known to work',
    anchors: [
      'Dismisses theory and wants only the proven answer.',
      'Prefers practical steps and tolerates a little explanation.',
      'Takes interest in an idea when it helps the task.',
      'Asks why, compares explanations and enjoys a hard problem.',
      'Chases the underlying principle even when nothing requires it.',
    ],
  },
  imagination: {
    trait: 'openness',
    label: 'Imagination',
    meaning: 'openness to novelty, aesthetics and unusual possibilities',
    probe: 'whether they are drawn to an unfamiliar, creative option or to the familiar one',
    anchors: [
      'Rejects the unfamiliar option on principle.',
      'Stays with the familiar and tries novelty only when pushed.',
      'Open to something new once the risk is contained.',
      'Leans toward the original option and adds ideas of their own.',
      'Seeks out the strange or beautiful option for its own sake.',
    ],
  },
  industriousness: {
    trait: 'conscientiousness',
    label: 'Industriousness',
    meaning: 'drive, follow-through and finishing what was started',
    probe: 'whether they push a task through to done or let it slide',
    anchors: [
      'Drops tasks, avoids effort and leaves things to sort themselves out.',
      'Puts work off, does enough to get by and often leaves it unfinished.',
      'Finishes what matters and lets smaller things slip.',
      'Follows through reliably and plans the time to finish.',
      'Finishes to a high personal standard whatever it costs.',
    ],
  },
  orderliness: {
    trait: 'conscientiousness',
    label: 'Orderliness',
    meaning: 'structure, planning, rules and tidiness',
    probe: 'whether they reach for a plan and a proper process or improvise',
    anchors: [
      'Improvises everything and dislikes plans, lists and process.',
      'Works loosely and accepts a messy fix without a concrete plan to clean it up.',
      'Uses a light plan and bends it when needed.',
      'Prefers a clear process, checks details and schedules the cleanup.',
      'Will not proceed until things are done properly and in order.',
    ],
  },
  enthusiasm: {
    trait: 'extroversion',
    label: 'Enthusiasm',
    meaning: 'warmth, sociability and energy from being with people',
    probe: 'whether time with a group of people charges them up or drains them',
    anchors: [
      'Avoids company and finds groups draining.',
      'Joins in briefly and prefers one person or being alone.',
      'Enjoys company in measured amounts.',
      'Seeks people out and shows visible energy with them.',
      'Wants the full room and is flat without it.',
    ],
  },
  assertiveness: {
    trait: 'extroversion',
    label: 'Assertiveness',
    meaning: 'taking charge, speaking up and leading',
    probe: 'whether they step forward to lead and speak first or hang back',
    anchors: [
      'Stays silent and waits for someone else to act.',
      'Hints or speaks privately and avoids taking the lead.',
      'Speaks up when it matters and shares the lead.',
      'Raises the issue directly and moves the group along.',
      'Takes command at once without being asked.',
    ],
  },
  compassion: {
    trait: 'agreeableness',
    label: 'Compassion',
    meaning: 'care for other people\'s feelings and wellbeing',
    probe: 'how much another person\'s feelings change what they do',
    anchors: [
      'Shows no interest in how the other person feels.',
      'Notices feelings and puts the task first.',
      'Weighs feelings alongside the task.',
      'Checks on the person and adjusts plans to help.',
      'Sets their own needs aside to ease someone\'s distress.',
    ],
  },
  politeness: {
    trait: 'agreeableness',
    label: 'Politeness',
    meaning: 'tact, deference and avoiding friction',
    probe: 'whether they soften or withhold a disagreement or say it bluntly',
    anchors: [
      'Blunt or combative, and fine with giving offense.',
      'Says the hard thing plainly with little cushioning.',
      'Direct, with reasonable tact.',
      'Softens criticism and looks for a gentle way in.',
      'Defers or stays quiet so that nobody is upset.',
    ],
  },
  withdrawal: {
    trait: 'neuroticism',
    label: 'Withdrawal',
    meaning: 'worry, self-doubt and discouragement',
    probe: 'how much they worry, second-guess themselves or replay a setback',
    anchors: [
      'Unbothered by risk or criticism and does not look back.',
      'A brief doubt that passes quickly.',
      'Ordinary concern that fits the situation.',
      'Worries ahead of time, replays it and doubts themselves.',
      'Expects the worst and is stopped or kept awake by it.',
    ],
  },
  volatility: {
    trait: 'neuroticism',
    label: 'Volatility',
    meaning: 'irritability and strong, fast emotional reactions',
    probe: 'how quickly they get irritated or upset, and whether it shows',
    anchors: [
      'Stays even when provoked.',
      'Mild annoyance that does not show.',
      'Gets annoyed when there is good reason, then settles.',
      'Irritation comes quickly and shows in what they say.',
      'Snaps, or swings sharply in mood over small things.',
    ],
  },
};

export const TRAIT_ASPECTS: Record<keyof OceanScores, readonly [AspectKey, AspectKey]> = {
  openness: ['intellect', 'imagination'],
  conscientiousness: ['industriousness', 'orderliness'],
  extroversion: ['enthusiasm', 'assertiveness'],
  agreeableness: ['compassion', 'politeness'],
  neuroticism: ['withdrawal', 'volatility'],
};
