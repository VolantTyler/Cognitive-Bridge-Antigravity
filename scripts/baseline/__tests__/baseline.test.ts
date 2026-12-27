import { describe, expect, it } from 'vitest';
import { getActiveDirectives } from '../../../src/constants';
import type { ChatClient, ChatRequest, LedgerEntry } from '../../benchmark/types';
import { HardStopError } from '../../benchmark/errors';
import { alignedLabel, blindJudgeMessages, parseBlindPick, stripHighlights, PROBES } from '../bridge';
import { loadBaselineConfig, parseBaselineConfig } from '../config';
import { estimateBaseline, main } from '../main';
import { bandStat, sampleSd, summarizeBands, summarizeBlind, summarizeSpread, spreadByTrait, TRAITS } from '../measures';
import { SCORER_SYSTEM_PROMPT } from '../../../src/mirror/scorer';
import { ASPECT_KEYS, ASPECTS } from '../../../src/mirror/aspects';
import { PERSONAS, bandOf, personaSystemPrompt } from '../personas';
import { OPENING_USER_TURN, formatSummary, personaMessages, runBaseline, type BaselineResult } from '../run';

const config = loadBaselineConfig();

const ANSWER = 'I would fix it properly and tell the team.';

/** A scorer reply whose raw scores land on the given trait scores after the medium-confidence pull. */
function profileReply(scores: Record<string, number>): string {
  return JSON.stringify(Object.fromEntries(ASPECT_KEYS.map((key) => {
    const score = 50 + (scores[ASPECTS[key].trait] - 50) / 0.9;
    return [key, { evidence: [{ quote: 'fix it properly', supports: score < 50 ? 'low' : 'high' }], score }];
  })));
}

/** Answers by role. The Mirror scores the persona's own target, so every measure is perfect. */
function scriptedClient(overrides: Partial<{
  mirror: (request: ChatRequest, calls: number) => string;
  judge: (request: ChatRequest) => string;
}> = {}): { client: ChatClient; requests: ChatRequest[] } {
  const requests: ChatRequest[] = [];
  let mirrorCalls = 0;
  const client: ChatClient = {
    async complete(request) {
      requests.push(request);
      const tag = request.scenarioId ?? '';
      const persona = PERSONAS.find((item) => tag.startsWith(`${item.id}:`));
      let content: string;
      if (request.model === config.models.judge.id) {
        content = overrides.judge
          ? overrides.judge(request)
          : `{"aligned": "${request.messages[1].content.includes('REPLY A:\nALIGNED') ? 'A' : 'B'}"}`;
      } else if (tag.includes(':answer-')) {
        content = ANSWER;
      } else if (tag.endsWith(':aligned')) {
        content = 'ALIGNED <mark-bridge explanation="congruent">reply</mark-bridge>';
      } else if (tag.endsWith(':unaligned')) {
        content = 'UNALIGNED reply';
      } else {
        mirrorCalls += 1;
        const answers = request.messages.filter((message) => message.role === 'user').length - 1;
        content = overrides.mirror
          ? overrides.mirror(request, mirrorCalls)
          : tag.endsWith('score')
            ? profileReply(persona!.target as unknown as Record<string, number>)
            : `Noted.\n\nNext question: What next? (Question ${answers + 1}/5)`;
      }
      return { content, modelVersion: request.model, promptTokens: 100, completionTokens: 50, usageEstimated: false, provider: null };
    },
  };
  return { client, requests };
}

async function run(overrides: Parameters<typeof scriptedClient>[0] = {}, extra: Partial<Parameters<typeof runBaseline>[0]> = {}) {
  const { client, requests } = scriptedClient(overrides);
  const ledger: LedgerEntry[] = [];
  let written: BaselineResult | null = null;
  const result = await runBaseline({
    config,
    client,
    writeLedger: (_path, entry) => { ledger.push(entry); },
    writeResults: (_path, value) => { written = value; },
    now: () => new Date('2026-12-24T00:00:00Z'),
    ...extra,
  });
  return { result, requests, ledger, written: written as BaselineResult | null };
}

describe('personas', () => {
  it('covers both poles of every trait and two mixed profiles', () => {
    expect(PERSONAS).toHaveLength(12);
    expect(new Set(PERSONAS.map((persona) => persona.id)).size).toBe(12);
    for (const trait of TRAITS) {
      const single = PERSONAS.filter((persona) => TRAITS.filter((t) => bandOf(persona.target[t]) !== 'mid').length === 1);
      expect(single.some((persona) => bandOf(persona.target[trait]) === 'high')).toBe(true);
      expect(single.some((persona) => bandOf(persona.target[trait]) === 'low')).toBe(true);
    }
    const mixed = PERSONAS.filter((persona) => TRAITS.filter((t) => bandOf(persona.target[t]) !== 'mid').length > 1);
    expect(mixed).toHaveLength(2);
  });

  it('gives every persona at least one active directive and no trait words to recite', () => {
    for (const persona of PERSONAS) {
      expect(getActiveDirectives(persona.target).length).toBeGreaterThan(0);
      expect(personaSystemPrompt(persona)).toContain('Do not name personality traits');
    }
  });
});

describe('measures', () => {
  it('computes the sample standard deviation', () => {
    expect(sampleSd([50])).toBeNull();
    expect(sampleSd([40, 60])).toBeCloseTo(14.142, 3);
    expect(sampleSd([70, 70, 70])).toBe(0);
  });

  it('reports the most common band and the designed band separately', () => {
    const stat = bandStat([80, 75, 65, 90, 85], 'high');
    expect(stat.modal_band).toBe('high');
    expect(stat.modal_share).toBe(0.8);
    expect(stat.expected_share).toBe(0.8);
    const wrong = bandStat([50, 55, 60, 45, 80], 'high');
    expect(wrong.modal_band).toBe('mid');
    expect(wrong.modal_share).toBe(0.8);
    expect(wrong.expected_share).toBe(0.2);
    expect(bandStat([], 'low').modal_share).toBeNull();
  });

  it('treats 30 and 70 as mid, as the product does', () => {
    expect(bandOf(30)).toBe('mid');
    expect(bandOf(70)).toBe('mid');
    expect(bandOf(29)).toBe('low');
    expect(bandOf(71)).toBe('high');
  });

  it('fails the spread target when any cell is over it', () => {
    const tight = { openness: 50, conscientiousness: 50, extroversion: 50, agreeableness: 50, neuroticism: 50 };
    const loose = { ...tight, neuroticism: 80 };
    const summary = summarizeSpread([spreadByTrait([tight, tight, loose])]);
    expect(summary.cells).toBe(5);
    expect(summary.cells_within_target).toBe(4);
    expect(summary.meets_target).toBe(false);
    expect(summary.by_trait.openness).toBe(0);
  });

  it('leaves unjudged pairs out of the blind accuracy', () => {
    const summary = summarizeBlind([{ correct: true }, { correct: false }, { correct: null }]);
    expect(summary.total).toBe(2);
    expect(summary.accuracy).toBe(0.5);
    expect(summarizeBlind([]).accuracy).toBeNull();
    expect(summarizeBands([]).meets_target).toBeNull();
  });
});

describe('blind identification helpers', () => {
  it('removes highlight tags and their explanations', () => {
    const text = stripHighlights('Start. <mark-bridge explanation="High agreeableness, congruent">Let\'s explore this.</mark-bridge> End.');
    expect(text).toBe("Start. Let's explore this. End.");
    expect(text).not.toContain('congruent');
  });

  it('balances which label holds the aligned reply', () => {
    const labels = PERSONAS.flatMap((_, p) => PROBES.map((__, q) => alignedLabel(p, q)));
    expect(labels.filter((label) => label === 'A')).toHaveLength(labels.length / 2);
  });

  it('reads the judge pick and rejects anything else', () => {
    expect(parseBlindPick('{"aligned": "B"}')).toBe('B');
    expect(parseBlindPick('```json\n{ "aligned":"a" }\n```')).toBe('A');
    expect(parseBlindPick('B')).toBe('B');
    expect(parseBlindPick('Both are plausible.')).toBeNull();
  });

  it('shows the judge the profile and directives but not which reply is which', () => {
    const [system, user] = blindJudgeMessages({ scores: PERSONAS[0].target, userMessage: 'Q', replyA: 'one', replyB: 'two' });
    expect(system.content).toContain('{"aligned": "A"}');
    expect(user.content).toContain('Openness: 85/100');
    expect(user.content).toContain('[congruent] Explore novel angles');
    expect(user.content).not.toMatch(/unaligned reply is|MIS-ALIGNMENT/);
  });
});

describe('config', () => {
  it('refuses a judge from the bots\' own model family', () => {
    const raw = JSON.parse(JSON.stringify({
      run_label: 'x', baseUrl: 'https://example.test',
      models: {
        mirror: { id: 'google/a', inputPerMillionUsd: 1, outputPerMillionUsd: 1 },
        scorer: { id: 'google/a', inputPerMillionUsd: 1, outputPerMillionUsd: 1 },
        bot: { id: 'google/a', inputPerMillionUsd: 1, outputPerMillionUsd: 1 },
        persona: { id: 'google/b', inputPerMillionUsd: 1, outputPerMillionUsd: 1 },
        judge: { id: 'google/c', inputPerMillionUsd: 1, outputPerMillionUsd: 1 },
      },
      temperature: { mirror: 1, scorer: 0, bot: 1, persona: 1, judge: 0 },
      maxOutputTokens: 100, reasoningEffort: 'minimal', questionsPerInterview: 5, interviewsPerPersona: 1, spreadRepeats: 2, hardStopUsd: 1,
      paths: { results: 'a.json', ledger: 'b.jsonl' },
    }));
    expect(() => parseBaselineConfig(raw)).toThrow('different model family');
    raw.models.judge.id = 'anthropic/c';
    expect(parseBaselineConfig(raw).models.judge.id).toBe('anthropic/c');
  });

  it('estimates the shipped run without a network call', () => {
    const estimate = estimateBaseline(config);
    expect(estimate.calls).toEqual({ persona: 300, mirror: 240, scorer: 180, bot: 72, judge: 36 });
    expect(estimate.upper_bound_usd).toBeLessThan(config.hardStopUsd);
  });

  it('dry run needs no key and a live run refuses to start without one', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = { env: {}, stdout: (m: string) => out.push(m), stderr: (m: string) => err.push(m) };
    expect(await main(['--dry-run'], io)).toBe(0);
    expect(out[0]).toContain('828 calls');
    expect(await main(['--dry-run', '--skip-blind'], io)).toBe(0);
    expect(out[1]).toContain('720 calls');
    expect(await main([], io)).toBe(1);
    expect(err[0]).toContain('OPENROUTER_API_KEY is not set');
  });
});

describe('runBaseline', () => {
  it('runs every stage and reports perfect measures for a perfect scorer and judge', async () => {
    const { result, requests, ledger, written } = await run();
    expect(written).toBe(result);
    expect(requests).toHaveLength(828);
    expect(ledger).toHaveLength(828);
    expect(result.counts).toEqual({ personas: 12, interviews_per_persona: 5, questions_per_interview: 5, spread_repeats: 10, probes: 3 });
    expect(result.summary.failed_interviews).toBe(0);
    expect(result.summary.score_spread).toMatchObject({ mean_sd: 0, cells: 60, cells_within_target: 60, meets_target: true });
    expect(result.summary.band_agreement).toMatchObject({ mean_modal_share: 1, expected_match_share: 1, cells_at_target: 60, meets_target: true });
    expect(result.summary.blind_identification).toMatchObject({ total: 36, correct: 36, accuracy: 1, meets_target: true });
    expect(result.summary.cost_usd).toBeCloseTo(ledger.reduce((sum, entry) => sum + entry.cost_usd, 0), 10);
    expect(result.judge_version).toBe(config.models.judge.id);
    expect(formatSummary(result)).toContain('36/36 correct (100%)');
  });

  it('uses the product prompts and keeps each speaker on the right side', async () => {
    const { result, requests } = await run({}, { personas: [PERSONAS[0]], probes: [PROBES[0]] });
    const firstAnswer = requests[0];
    expect(firstAnswer.messages[0].content).toContain('product researcher');
    expect(firstAnswer.messages[1]).toMatchObject({ role: 'user' });
    expect(firstAnswer.messages[1].content).toContain('Welcome to the Mirror');
    expect(firstAnswer.messages.some((message) => message.content === OPENING_USER_TURN)).toBe(false);
    const firstMirror = requests[1];
    expect(firstMirror.messages[0].content).toContain('You are "The Mirror"');
    expect(firstMirror.messages.map((message) => message.role)).toEqual(['system', 'user', 'assistant', 'user']);
    const transcript = result.personas[0].interviews[0].transcript;
    expect(transcript.filter((message) => message.role === 'user')).toHaveLength(6);
    expect(personaMessages(PERSONAS[0], transcript).at(-1)?.role).toBe('assistant');
    const judge = requests.find((request) => request.kind === 'judge') as ChatRequest;
    expect(judge.temperature).toBe(0);
    const scorer = requests.find((request) => request.scenarioId === `${PERSONAS[0].id}:score`) as ChatRequest;
    expect(scorer.messages[0].content).toBe(SCORER_SYSTEM_PROMPT);
    expect(scorer.temperature).toBe(0);
    expect(judge.messages[1].content).not.toContain('mark-bridge');
    const bots = requests.filter((request) => /:(un)?aligned$/.test(request.scenarioId ?? ''));
    expect(bots[0].messages[0].content).toContain('You are an aligned AI assistant');
    expect(bots[1].messages[0].content).toContain('You are an UNALIGNED AI assistant');
  });

  it('retries a scoring call once and keeps scoring notes out of the transcript', async () => {
    let scoringAttempts = 0;
    const { result } = await run({
      mirror: (request) => {
        if (!request.scenarioId?.endsWith('score')) return 'Noted.\nbleed_risk: true\n\nNext question: And then? (Question 2/5)';
        scoringAttempts += 1;
        return scoringAttempts === 1 ? 'I need a moment.' : profileReply({ ...PERSONAS[0].target });
      },
    }, { personas: [PERSONAS[0]], probes: [], config: { ...config, interviewsPerPersona: 1, spreadRepeats: 1 } });
    const interview = result.personas[0].interviews[0];
    expect(interview.ok).toBe(true);
    expect(interview.scores?.openness).toBe(85);
    expect(interview.aspects?.intellect.confidence).toBe('medium');
    expect(interview.transcript.some((message) => message.content.includes('bleed_risk'))).toBe(false);
  });

  it('holds the ten-question interview when the config asks for it', async () => {
    const { result } = await run({}, { personas: [PERSONAS[0]], probes: [], config: { ...config, questionsPerInterview: 10, interviewsPerPersona: 1, spreadRepeats: 1 } });
    const { transcript } = result.personas[0].interviews[0];
    expect(transcript[1].content).toContain('(Question 1/10)');
    expect(transcript.filter((message) => message.content === ANSWER)).toHaveLength(10);
  });

  it('rescores recorded transcripts without holding interviews or running the bots', async () => {
    const recorded = (await run({}, { personas: [PERSONAS[0]], probes: [] })).result;
    const { result, requests } = await run({}, { personas: [PERSONAS[0]], recorded });
    expect(requests).toHaveLength(15);
    expect(requests.every((request) => request.scenarioId?.endsWith('score'))).toBe(true);
    expect(result.personas[0].interviews[0].transcript).toEqual(recorded.personas[0].interviews[0].transcript);
  });

  it('records a failed interview and an unparsed judge reply without stopping the run', async () => {
    const { result } = await run({
      mirror: (request) => (request.scenarioId?.endsWith('score') ? 'No scores today.' : 'Next question: Go on? (Question 2/5)'),
      judge: () => 'Hard to say.',
    }, { personas: [PERSONAS[0]], config: { ...config, interviewsPerPersona: 2, spreadRepeats: 2 } });
    const persona = result.personas[0];
    expect(persona.interviews.every((item) => !item.ok && item.error?.includes('no usable profile'))).toBe(true);
    expect(persona.spread).toBeNull();
    expect(result.summary.failed_interviews).toBe(2);
    expect(result.summary.score_spread.meets_target).toBeNull();
    expect(persona.blind.every((item) => item.correct === null && item.error)).toBe(true);
    expect(result.summary.blind_identification.total).toBe(0);
  });

  it('stops before a call that would pass the spending limit', async () => {
    await expect(run({}, { config: { ...config, hardStopUsd: 0.0001 } })).rejects.toBeInstanceOf(HardStopError);
  });

  it('ledgers a failed call as an estimate', async () => {
    const ledger: LedgerEntry[] = [];
    const client: ChatClient = { async complete() { throw new Error('boom'); } };
    const result = await runBaseline({
      config: { ...config, interviewsPerPersona: 1 },
      client,
      personas: [PERSONAS[0]],
      probes: [],
      writeLedger: (_path, entry) => { ledger.push(entry); },
      writeResults: () => undefined,
    });
    expect(result.personas[0].interviews[0].error).toBe('boom');
    expect(ledger).toHaveLength(1);
    expect(ledger[0].estimated).toBe(true);
  });
});
