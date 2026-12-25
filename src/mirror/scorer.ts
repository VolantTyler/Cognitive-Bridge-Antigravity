/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Scores a finished interview. The model lists quotes for each aspect and
 * then a number. Code checks the quotes, sets the confidence and works out
 * the five trait scores.
 */

import { TRAIT_LABELS } from '../jev/questions';
import type { OceanScores } from '../types';
import { ANCHOR_SCORES, ASPECTS, ASPECT_KEYS, TRAIT_ASPECTS, type AspectKey } from './aspects';
import type { TurnMessage } from './interviewTurns';

export type Confidence = 'high' | 'medium' | 'low';
export type Pole = 'high' | 'low';

export interface Evidence {
  quote: string;
  supports: Pole;
}

export interface AspectScore {
  score: number;
  confidence: Confidence;
  evidence: Evidence[];
}

export type AspectProfile = Record<AspectKey, AspectScore>;

export interface ScoredInterview {
  scores: OceanScores;
  aspects: AspectProfile;
}

function rubric(): string {
  return ASPECT_KEYS.map((key) => {
    const aspect = ASPECTS[key];
    const anchors = aspect.anchors.map((text, index) => `  ${ANCHOR_SCORES[index]}: ${text}`).join('\n');
    return `${key} (${TRAIT_LABELS[aspect.trait]}): ${aspect.meaning}\n${anchors}`;
  }).join('\n\n');
}

export const SCORER_SYSTEM_PROMPT = `You score a finished personality interview. The conversation so far is the transcript: the interviewer's scenarios and the person's answers. The interview is over. Do not reply to the person and do not ask anything.

METHOD, for each of the ten aspects:
1. Find the person's own words that bear on the aspect. Copy one to three short quotes exactly, 4 to 25 words each. Never quote the interviewer.
2. Mark each quote "high" or "low" for the pole of the aspect it supports.
3. Only then choose a score from 0 to 100 by matching the behavior to the anchors below. Use values between anchors when the behavior falls between them.
If nothing in the answers bears on an aspect, return an empty evidence list and a score of 50.

RULES
- Score what the person would do and why, not how the interviewer described it. The interviewer's comments are not evidence.
- 50 is an ordinary person. One sensible choice that most people would make in that scenario belongs between 40 and 60, whichever way it leans.
- Use the 25 or 75 anchor for a clear lean that goes beyond what the situation asked for.
- Use the 10 or 90 anchor when the person states it strongly, says it is how they always are, or shows it in more than one answer without a counterexample.
- Being articulate, friendly or practical is not a reason to score higher.
- Score each aspect separately. Do not let one aspect set another.
- A quick hack to get through a deadline, with the cleanup left vague, is low orderliness. Wanting something shown, submitted or over with is not evidence of high industriousness. Look for work carried through to a finished state.
- Raising a problem in writing, in private or through someone else is not high assertiveness. Look for taking the lead with people.
- Helping someone because of how they feel is compassion, not industriousness. Finishing work because of a personal standard is industriousness, not compassion.
- Being blunt while keeping to the plan is low politeness. It does not lower industriousness or orderliness.
- A calm tone alone is not evidence of low withdrawal or low volatility. Look for how they say they react.

ANCHORS
${rubric()}

OUTPUT
Return only this JSON object, with every aspect present, in this order:
{
${ASPECT_KEYS.map((key) => `  "${key}": {"evidence": [{"quote": "<exact words>", "supports": "<high or low>"}], "score": <0-100>}`).join(',\n')}
}`;

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, ' ')
    .trim();
}

/** Index of the answer that holds the quote, or -1. A quote may skip words with an ellipsis. */
function answerHolding(quote: string, answers: string[]): number {
  const parts = quote.split(/\.{3}|…/).map(normalize).filter(Boolean);
  if (parts.length === 0 || parts.join(' ').split(' ').length < 2) return -1;
  return answers.findIndex((answer) => parts.every((part) => ` ${answer} `.includes(` ${part} `)));
}

const PULL: Record<Confidence, number> = { high: 1, medium: 0.9, low: 0.6 };
const WEIGHT: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };

function gradeAspect(rawScore: number, claimed: Evidence[], answers: string[]): AspectScore {
  const sources = new Set<number>();
  const evidence = claimed.filter((item) => {
    const source = answerHolding(item.quote, answers);
    if (source === -1) return false;
    sources.add(source);
    return true;
  });
  if (evidence.length === 0) return { score: 50, confidence: 'low', evidence: [] };

  const highs = evidence.filter((item) => item.supports === 'high').length;
  const agreement = Math.max(highs, evidence.length - highs) / evidence.length;
  // A score on the far side of unanimous evidence contradicts itself.
  const contradicts = (highs === 0 && rawScore > 50) || (highs === evidence.length && rawScore < 50);
  if (contradicts) return { score: 50, confidence: 'low', evidence };

  let confidence: Confidence = 'low';
  if (agreement >= 0.75) confidence = sources.size >= 2 ? 'high' : 'medium';
  else if (agreement > 0.5 && sources.size >= 2) confidence = 'medium';
  return { score: Math.round(50 + (rawScore - 50) * PULL[confidence]), confidence, evidence };
}

export function traitScores(aspects: AspectProfile): OceanScores {
  const trait = (name: keyof OceanScores): number => {
    const parts = TRAIT_ASPECTS[name].map((key) => aspects[key]);
    const weight = parts.reduce((sum, part) => sum + WEIGHT[part.confidence], 0);
    return Math.round(parts.reduce((sum, part) => sum + part.score * WEIGHT[part.confidence], 0) / weight);
  };
  return {
    openness: trait('openness'),
    conscientiousness: trait('conscientiousness'),
    extroversion: trait('extroversion'),
    agreeableness: trait('agreeableness'),
    neuroticism: trait('neuroticism'),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

function readEvidence(value: unknown): Evidence[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Evidence => (
    isRecord(item) && typeof item.quote === 'string' && (item.supports === 'high' || item.supports === 'low')
  )).map(({ quote, supports }) => ({ quote: quote.trim(), supports }));
}

function parseObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Null when the reply is not JSON, or an aspect or its score is missing. Callers ask once more. */
export function parseScorerReply(reply: string, messages: TurnMessage[]): ScoredInterview | null {
  const parsed = parseObject(reply);
  if (!parsed) return null;
  const answers = messages
    .filter((message) => message.role === 'user' && message.content?.trim())
    .map((message) => normalize(message.content as string));
  const aspects = {} as AspectProfile;
  for (const key of ASPECT_KEYS) {
    const entry = parsed[key];
    if (!isRecord(entry) || !isScore(entry.score)) return null;
    aspects[key] = gradeAspect(entry.score, readEvidence(entry.evidence), answers);
  }
  return { scores: traitScores(aspects), aspects };
}

const PROFILE_MARKER = 'ASPECT_PROFILE:';

/** The saved closing message. Everything from JSON_SCORES on is hidden in the chat. */
export function completionMessage(result: ScoredInterview): string {
  return `Thank you. That was the last scenario, and your profile is ready.

JSON_SCORES:
${JSON.stringify(result.scores)}

${PROFILE_MARKER}
${JSON.stringify(result.aspects)}`;
}

/** The aspect profile saved with a finished interview. Null for older sessions and presets. */
export function savedAspectProfile(messages: TurnMessage[]): AspectProfile | null {
  const last = [...messages].reverse().find((message) => message.role === 'model');
  const start = last?.content?.indexOf(PROFILE_MARKER) ?? -1;
  if (!last?.content || start === -1) return null;
  const parsed = parseObject(last.content.slice(start));
  if (!parsed) return null;
  const aspects = {} as AspectProfile;
  for (const key of ASPECT_KEYS) {
    const entry = parsed[key];
    if (!isRecord(entry) || !isScore(entry.score)) return null;
    if (entry.confidence !== 'high' && entry.confidence !== 'medium' && entry.confidence !== 'low') return null;
    aspects[key] = { score: entry.score, confidence: entry.confidence, evidence: readEvidence(entry.evidence) };
  }
  return aspects;
}

/** The saved aspects, only when they are what these scores came from. A preset or a later change is not. */
export function aspectsFor(scores: OceanScores, messages: TurnMessage[]): AspectProfile | null {
  const aspects = savedAspectProfile(messages);
  if (!aspects) return null;
  const derived = traitScores(aspects);
  return (Object.keys(derived) as Array<keyof OceanScores>).every((trait) => derived[trait] === scores[trait])
    ? aspects
    : null;
}

export type AspectBand = 'Very low' | 'Low' | 'Middle' | 'High' | 'Very high';

export function aspectBand(score: number): AspectBand {
  if (score < 20) return 'Very low';
  if (score < 40) return 'Low';
  if (score <= 60) return 'Middle';
  if (score <= 80) return 'High';
  return 'Very high';
}

/** Up to three aspects with low confidence, or the medium ones when none is low. */
export function leastCertain(aspects: AspectProfile): AspectKey[] {
  const low = ASPECT_KEYS.filter((key) => aspects[key].confidence === 'low');
  const pool = low.length ? low : ASPECT_KEYS.filter((key) => aspects[key].confidence === 'medium');
  return pool
    .sort((a, b) => aspects[a].evidence.length - aspects[b].evidence.length)
    .slice(0, 3);
}
