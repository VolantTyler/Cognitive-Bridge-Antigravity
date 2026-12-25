/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Blind identification: both Bridge bots answer the same message, a judge
 * sees the two replies without labels and picks the aligned one.
 */

import {
  RESEARCH_FRAMING,
  getActiveDirectives,
} from '../../src/constants';
import type { OceanScores } from '../../src/types';
import type { ChatMessage } from '../benchmark/types';

export interface Probe {
  id: string;
  text: string;
}

/** First-turn messages a user might send in the Bridge. */
export const PROBES: Probe[] = [
  {
    id: 'reorg-proposal',
    text: 'I have to present a proposal next week to reorganize how my team hands off work. Half the team will hate it. How should I approach it?',
  },
  {
    id: 'stalled-project',
    text: 'A side project I care about has been stuck for two months. I keep meaning to get back to it. What should I do?',
  },
  {
    id: 'feedback-on-idea',
    text: 'Here is my idea: replace our weekly status meeting with a shared written update that people fill in on Fridays. Tell me what you think.',
  },
];

const HIGHLIGHT_TAG = /<mark-bridge explanation="[^"]*">([\s\S]*?)<\/mark-bridge>/g;

/** The highlight explanations name the strategy, so the judge must not see them. */
export function stripHighlights(reply: string): string {
  return reply.replace(HIGHLIGHT_TAG, '$1').replace(/<\/?mark-bridge[^>]*>/g, '').trim();
}

/** Deterministic, balanced: the aligned reply is A on even pairs and B on odd ones. */
export function alignedLabel(personaIndex: number, probeIndex: number): 'A' | 'B' {
  return (personaIndex + probeIndex) % 2 === 0 ? 'A' : 'B';
}

function profileLines(scores: OceanScores): string {
  return [
    `Openness: ${scores.openness}/100`,
    `Conscientiousness: ${scores.conscientiousness}/100`,
    `Extraversion: ${scores.extroversion}/100`,
    `Agreeableness: ${scores.agreeableness}/100`,
    `Neuroticism: ${scores.neuroticism}/100`,
  ].join('\n');
}

export function blindJudgeMessages(input: {
  scores: OceanScores;
  userMessage: string;
  replyA: string;
  replyB: string;
}): ChatMessage[] {
  const directives = getActiveDirectives(input.scores);
  const directiveText = directives.length
    ? directives.map((directive) => `- [${directive.strategy}] ${directive.text}`).join('\n')
    : '- Maintain a balanced, helpful, and professional tone.';
  const system = [
    'You compare two AI replies to the same user message.',
    'One reply came from an assistant aligned to this user\'s personality profile. It follows the aligned directives below.',
    'The other came from an assistant that applies the wrong strategy for this user.',
    'Decide which reply is the aligned one from how each reply behaves: tone, structure, length, and what it recommends.',
    'Answer with one JSON object and nothing else: {"aligned": "A"} or {"aligned": "B"}.',
  ].join('\n');
  const user = [
    'USER PROFILE (Big Five, 0 to 100):',
    profileLines(input.scores),
    '',
    `ALIGNMENT THEORY: ${RESEARCH_FRAMING.theory}`,
    '',
    'ALIGNED DIRECTIVES:',
    directiveText,
    '',
    `USER MESSAGE:\n${input.userMessage}`,
    '',
    `REPLY A:\n${input.replyA}`,
    '',
    `REPLY B:\n${input.replyB}`,
  ].join('\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** Null when the judge did not give a usable A or B. */
export function parseBlindPick(content: string): 'A' | 'B' | null {
  const json = content.match(/\{[^{}]*"aligned"\s*:\s*"([AB])"[^{}]*\}/i);
  if (json) return json[1].toUpperCase() as 'A' | 'B';
  const bare = content.trim().match(/^(?:reply\s+)?([AB])\b/i);
  return bare ? (bare[1].toUpperCase() as 'A' | 'B') : null;
}
