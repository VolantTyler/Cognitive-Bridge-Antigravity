/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { ASPECT_KEYS, type AspectKey } from './aspects';
import { INTERVIEW_PLANS, interviewerPrompt } from './interviewPlan';
import type { TurnMessage } from './interviewTurns';
import { aspectsFor, completionMessage, leastCertain, parseScorerReply, savedAspectProfile, type Pole } from './scorer';

const transcript: TurnMessage[] = [
  { role: 'model', content: 'Do you hack it, or carefully plan the cleanup?' },
  { role: 'user', content: "I'd just slap something together. We can worry about cleaning it up later." },
  { role: 'model', content: 'And the report?' },
  { role: 'user', content: 'I would leave it half done, it’ll sort itself out.' },
];

type Entry = { score: number; evidence?: Array<{ quote: string; supports: Pole }> };

function score(entries: Partial<Record<AspectKey, Entry>>) {
  const reply = Object.fromEntries(ASPECT_KEYS.map((key) => [key, { evidence: [], score: 50, ...entries[key] }]));
  return parseScorerReply(JSON.stringify(reply), transcript);
}

describe('scorer', () => {
  it('scores low conscientiousness from consistent low evidence across answers', () => {
    const result = score({
      orderliness: { score: 15, evidence: [
        { quote: 'slap something together', supports: 'low' },
        { quote: "it'll sort itself out", supports: 'low' },
      ] },
      industriousness: { score: 20, evidence: [{ quote: 'leave it half done', supports: 'low' }] },
    });
    expect(result?.aspects.orderliness).toMatchObject({ score: 15, confidence: 'high' });
    expect(result?.aspects.industriousness).toMatchObject({ score: 23, confidence: 'medium' });
    expect(result?.scores.conscientiousness).toBe(18);
  });

  it('drops quotes the person never said, including the interviewer\'s words', () => {
    const result = score({
      orderliness: { score: 90, evidence: [
        { quote: 'carefully plan the cleanup', supports: 'high' },
        { quote: 'I always keep a checklist', supports: 'high' },
      ] },
    });
    expect(result?.aspects.orderliness).toEqual({ score: 50, confidence: 'low', evidence: [] });
  });

  it('does not accept a high score when every quote supports the low pole', () => {
    const result = score({
      orderliness: { score: 75, evidence: [{ quote: 'slap something together', supports: 'low' }] },
    });
    expect(result?.aspects.orderliness).toMatchObject({ score: 50, confidence: 'low' });
  });

  it('pulls a score from mixed evidence toward the middle', () => {
    const result = score({
      volatility: { score: 90, evidence: [
        { quote: 'slap something together', supports: 'high' },
        { quote: 'leave it half done', supports: 'low' },
      ] },
    });
    expect(result?.aspects.volatility).toMatchObject({ score: 74, confidence: 'low' });
  });

  it('rejects a reply with a missing aspect, a non-numeric score or no JSON', () => {
    expect(parseScorerReply('{"intellect": {"score": 50}}', transcript)).toBeNull();
    expect(score({ intellect: { score: '<0-100>' as unknown as number } })).toBeNull();
    expect(parseScorerReply('One moment.', transcript)).toBeNull();
  });

  it('saves and restores the profile with its scores, and ignores it for other scores', () => {
    const result = score({ orderliness: { score: 15, evidence: [{ quote: 'slap something together', supports: 'low' }] } });
    if (!result) throw new Error('expected a result');
    const saved = [...transcript, { role: 'model', content: completionMessage(result) }];
    expect(savedAspectProfile(saved)).toEqual(result.aspects);
    expect(aspectsFor(result.scores, saved)).toEqual(result.aspects);
    expect(aspectsFor({ ...result.scores, openness: 90 }, saved)).toBeNull();
    expect(savedAspectProfile(transcript)).toBeNull();
    expect(leastCertain(result.aspects)).toHaveLength(3);
  });
});

describe('interview plan', () => {
  it('probes every aspect once in the quick interview and twice in the full one', () => {
    for (const [length, times] of [[5, 1], [10, 2]] as const) {
      const targets = INTERVIEW_PLANS[length].flat();
      expect(INTERVIEW_PLANS[length]).toHaveLength(length);
      for (const key of ASPECT_KEYS) expect(targets.filter((target) => target === key)).toHaveLength(times);
    }
  });

  it('never gives the interviewer trait names, aspect names or a score format', () => {
    for (let question = 2; question <= 10; question += 1) {
      const prompt = interviewerPrompt(question, 10);
      expect(prompt).not.toMatch(/JSON_SCORES|bleed_risk|openness|conscientiousness|extr[ao]version|agreeableness|neuroticism/i);
      expect(prompt).not.toMatch(new RegExp(ASPECT_KEYS.join('|'), 'i'));
      expect(prompt).toContain(`(Question ${question}/10)`);
    }
  });
});
