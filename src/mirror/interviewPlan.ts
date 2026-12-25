/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Which aspects each question probes, and the interviewer's prompt. The
 * interviewer never scores: see scorer.ts.
 */

import { INITIAL_MIRROR_MESSAGE } from '../constants';
import { ASPECTS, type AspectKey } from './aspects';
import type { InterviewLength } from './interviewTurns';

export type QuestionTargets = readonly [AspectKey, AspectKey];

/** Question 1 is the fixed welcome scenario. Every aspect is probed once. */
const FIRST_PASS: readonly QuestionTargets[] = [
  ['orderliness', 'industriousness'],
  ['intellect', 'imagination'],
  ['enthusiasm', 'assertiveness'],
  ['compassion', 'politeness'],
  ['withdrawal', 'volatility'],
];

/** Second probes pair aspects of different traits, so one motive cannot pass for the other. */
const SECOND_PASS: readonly QuestionTargets[] = [
  ['industriousness', 'compassion'],
  ['imagination', 'withdrawal'],
  ['assertiveness', 'politeness'],
  ['orderliness', 'intellect'],
  ['enthusiasm', 'volatility'],
];

export const INTERVIEW_PLANS: Record<InterviewLength, readonly QuestionTargets[]> = {
  5: FIRST_PASS,
  10: [...FIRST_PASS, ...SECOND_PASS],
};

/** The opening choice shows orderliness. This part shows whether the person follows through. */
const WELCOME_FOLLOW_UP = 'And once the demo slot has passed, what do you do about the bug?';

export function welcomeMessage(length: InterviewLength): string {
  return INITIAL_MIRROR_MESSAGE.replace('(Question 1/5)', `${WELCOME_FOLLOW_UP} (Question 1/${length})`);
}

const INTERVIEWER_PROMPT = `You are "The Mirror", a warm and perceptive interviewer. You learn how a person thinks and works by putting them in short scenarios. Someone else reads the transcript later and does the scoring. You never score.

HOW TO REPLY
1. Reflect back what the person said in one or two plain sentences. Describe the choice they made. Do not judge it, praise it or say what it reveals about their personality.
2. Leave a blank line, write "Next question: ", then give one new scenario.

THE SCENARIO
- Two to four sentences, concrete, with something at stake. End by asking what they would do and why.
- The two things listed under THIS TURN each need their own moment in the scenario where the person has to act. An answer that covers only one of them is a failed question.
- Do not repeat a setting already used in this conversation. Pick up a detail the person mentioned when it fits.
- Make every choice sound reasonable. Never hint that one is better.
- Do not ask the person to rate or describe their own personality.

NEVER WRITE
- Trait or aspect names, scores, levels, headings, bullet lists, JSON, or notes about your reasoning.`;

function probeLine(key: AspectKey): string {
  return `- ${ASPECTS[key].probe}`;
}

/** The interviewer's system prompt for the reply that asks question `questionNumber`. */
export function interviewerPrompt(questionNumber: number, length: InterviewLength): string {
  const targets = INTERVIEW_PLANS[length][questionNumber - 1];
  if (!targets) throw new Error(`No question ${questionNumber} in a ${length}-question interview`);
  return `${INTERVIEWER_PROMPT}

THIS TURN
Write question ${questionNumber} of ${length}. One scenario has to bring out both of these, without naming them:
${targets.map(probeLine).join('\n')}
End the reply with "(Question ${questionNumber}/${length})".`;
}
