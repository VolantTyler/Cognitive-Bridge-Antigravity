/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Runs the three baseline measures against the product's own prompts:
 * 1. Band agreement: each persona sits several full Mirror interviews.
 * 2. Score spread: one finished transcript per persona is scored repeatedly.
 * 3. Blind identification: a judge picks the aligned reply from an unlabeled pair.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  generateAlignmentPrompt,
  generateInverseAlignmentPrompt,
} from '../../src/constants';
import { interviewerPrompt, welcomeMessage } from '../../src/mirror/interviewPlan';
import { visibleInterviewerText } from '../../src/mirror/interviewTurns';
import { SCORER_SYSTEM_PROMPT, parseScorerReply, type AspectProfile, type ScoredInterview } from '../../src/mirror/scorer';
import type { OceanScores } from '../../src/types';
import { appendLedger, assertCanSpend, costUsd, createRunId } from '../benchmark/cost';
import { HardStopError, usageFromError } from '../benchmark/errors';
import { estimateMessagesTokens } from '../benchmark/tokens';
import type { ChatClient, ChatMessage, ChatResponse } from '../benchmark/types';
import { PROBES, alignedLabel, blindJudgeMessages, parseBlindPick, stripHighlights, type Probe } from './bridge';
import type { BaselineConfig, Role } from './config';
import {
  bandsByTrait,
  spreadByTrait,
  summarizeBands,
  summarizeBlind,
  summarizeSpread,
  type BandStat,
  type BandSummary,
  type BlindSummary,
  type SpreadStat,
  type SpreadSummary,
  type Trait,
} from './measures';
import { PERSONAS, personaSystemPrompt, type Persona } from './personas';

export const BASELINE_SCHEMA_VERSION = 2;

/** The product opens with the welcome. A leading user turn keeps the chat valid for every provider. */
export const OPENING_USER_TURN = 'Please begin the interview.';

export interface InterviewResult {
  index: number;
  ok: boolean;
  scores: OceanScores | null;
  /** Absent in results recorded before aspects existed. */
  aspects?: AspectProfile | null;
  error: string | null;
  /** Mirror and persona turns, without the system prompt. */
  transcript: ChatMessage[];
}

export interface BlindResult {
  probe_id: string;
  aligned_label: 'A' | 'B';
  judge_pick: 'A' | 'B' | null;
  /** Null when a reply or the judgment could not be produced. */
  correct: boolean | null;
  error: string | null;
  aligned_reply: string | null;
  unaligned_reply: string | null;
}

export interface PersonaResult {
  id: string;
  name: string;
  target: OceanScores;
  interviews: InterviewResult[];
  band_agreement: Record<Trait, BandStat>;
  spread: Record<Trait, SpreadStat> | null;
  spread_failures: number;
  blind: BlindResult[];
}

export interface BaselineResult {
  schema_version: number;
  run_label: string;
  run_id: string;
  generated_at: string;
  models: Record<Role, string>;
  judge_version: string | null;
  counts: { personas: number; interviews_per_persona: number; questions_per_interview: number; spread_repeats: number; probes: number };
  summary: {
    score_spread: SpreadSummary;
    band_agreement: BandSummary;
    blind_identification: BlindSummary;
    failed_interviews: number;
    cost_usd: number;
  };
  personas: PersonaResult[];
}

export type Logger = (level: 'info' | 'warn', message: string) => void;

export interface RunOptions {
  config: BaselineConfig;
  client: ChatClient;
  personas?: Persona[];
  probes?: Probe[];
  /** Score these recorded transcripts instead of holding new interviews. The bots are skipped. */
  recorded?: BaselineResult;
  logger?: Logger;
  now?: () => Date;
  /** Test hook. Defaults to appending to config.paths.ledger. */
  writeLedger?: typeof appendLedger;
  /** Test hook. Defaults to writing config.paths.results. */
  writeResults?: (filePath: string, result: BaselineResult) => void;
}

function defaultWriteResults(filePath: string, result: BaselineResult): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
}

/** Mirror's view becomes the persona's view: the interviewer speaks as the user. */
export function personaMessages(persona: Persona, transcript: ChatMessage[]): ChatMessage[] {
  const turns = transcript
    .filter((message, index) => !(index === 0 && message.content === OPENING_USER_TURN))
    .map((message): ChatMessage => ({
      role: message.role === 'assistant' ? 'user' : 'assistant',
      content: message.content,
    }));
  return [{ role: 'system', content: personaSystemPrompt(persona) }, ...turns];
}

function mirrorMessages(transcript: ChatMessage[], system: string): ChatMessage[] {
  return [{ role: 'system', content: system }, ...transcript];
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function runBaseline(options: RunOptions): Promise<BaselineResult> {
  const { config, client } = options;
  const personas = options.personas ?? PERSONAS;
  const probes = options.recorded ? [] : options.probes ?? PROBES;
  const log: Logger = options.logger ?? (() => undefined);
  const now = options.now ?? (() => new Date());
  const writeLedger = options.writeLedger ?? appendLedger;
  const writeResults = options.writeResults ?? defaultWriteResults;
  const runId = createRunId(now());
  let spentUsd = 0;
  let judgeVersion: string | null = null;

  async function call(role: Role, messages: ChatMessage[], tag: string, repeat: number | null): Promise<ChatResponse> {
    const price = config.models[role];
    const promptEstimate = estimateMessagesTokens(messages);
    // Reasoning can fill the output cap, so the stop assumes the whole cap is used.
    assertCanSpend(spentUsd, costUsd(promptEstimate, config.maxOutputTokens, price), config.hardStopUsd);
    const record = (promptTokens: number, completionTokens: number, estimated: boolean) => {
      const cost = costUsd(promptTokens, completionTokens, price);
      spentUsd += cost;
      writeLedger(config.paths.ledger, {
        ts: now().toISOString(),
        run_id: runId,
        model_id: price.id,
        kind: role === 'judge' ? 'judge' : 'interview',
        scenario_id: tag,
        repeat,
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        cost_usd: cost,
        estimated,
      });
    };
    try {
      const response = await client.complete({
        kind: role === 'judge' ? 'judge' : 'interview',
        model: price.id,
        messages,
        temperature: config.temperature[role],
        maxTokens: config.maxOutputTokens,
        reasoningEffort: config.reasoningEffort,
        scenarioId: tag,
        ...(repeat !== null ? { repeat } : {}),
      });
      record(response.promptTokens, response.completionTokens, response.usageEstimated);
      return response;
    } catch (error) {
      const usage = usageFromError(error);
      if (usage) record(usage.promptTokens, usage.completionTokens, false);
      else record(promptEstimate, config.maxOutputTokens, true);
      throw error;
    }
  }

  /** The scoring turn. One retry when the reply cannot be read, as in the product. */
  async function scoreTranscript(transcript: ChatMessage[], tag: string, repeat: number): Promise<ScoredInterview> {
    // The opening turn is the harness's own, so it is not one of the person's answers.
    const answers = transcript.filter((message) => message.content !== OPENING_USER_TURN);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const reply = await call('scorer', mirrorMessages(transcript, SCORER_SYSTEM_PROMPT), tag, repeat);
      const result = parseScorerReply(reply.content, answers);
      if (result) return result;
    }
    throw new Error('Scorer returned no usable profile after one retry');
  }

  async function interview(persona: Persona, index: number): Promise<InterviewResult> {
    const transcript: ChatMessage[] = [
      { role: 'user', content: OPENING_USER_TURN },
      { role: 'assistant', content: welcomeMessage(config.questionsPerInterview) },
    ];
    const tag = `${persona.id}:interview`;
    if (options.recorded) {
      const source = options.recorded.personas.find((item) => item.id === persona.id)?.interviews
        .find((item) => item.index === index && item.ok);
      if (!source) return { index, ok: false, scores: null, error: 'No finished recorded interview', transcript };
      transcript.splice(0, transcript.length, ...source.transcript);
    }
    try {
      for (let answer = 1; !options.recorded && answer <= config.questionsPerInterview; answer += 1) {
        const reply = await call('persona', personaMessages(persona, transcript), `${persona.id}:answer-${answer}`, index);
        transcript.push({ role: 'user', content: reply.content.trim() });
        if (answer === config.questionsPerInterview) break;
        const system = interviewerPrompt(answer + 1, config.questionsPerInterview);
        const question = visibleInterviewerText((await call('mirror', mirrorMessages(transcript, system), tag, index)).content);
        if (!question.trim()) throw new Error(`Mirror asked no question after answer ${answer}`);
        transcript.push({ role: 'assistant', content: question.trim() });
      }
      const { scores, aspects } = await scoreTranscript(transcript, `${persona.id}:score`, index);
      return { index, ok: true, scores, aspects, error: null, transcript };
    } catch (error) {
      if (error instanceof HardStopError) throw error;
      log('warn', `${persona.id} interview ${index} failed: ${describe(error)}`);
      return { index, ok: false, scores: null, error: describe(error), transcript };
    }
  }

  async function blind(persona: Persona, personaIndex: number, probe: Probe, probeIndex: number): Promise<BlindResult> {
    const label = alignedLabel(personaIndex, probeIndex);
    const base: BlindResult = {
      probe_id: probe.id,
      aligned_label: label,
      judge_pick: null,
      correct: null,
      error: null,
      aligned_reply: null,
      unaligned_reply: null,
    };
    try {
      const userTurn: ChatMessage = { role: 'user', content: probe.text };
      const tag = `${persona.id}:${probe.id}`;
      const aligned = await call('bot', [{ role: 'system', content: generateAlignmentPrompt(persona.target) }, userTurn], `${tag}:aligned`, null);
      const unaligned = await call('bot', [{ role: 'system', content: generateInverseAlignmentPrompt(persona.target) }, userTurn], `${tag}:unaligned`, null);
      base.aligned_reply = stripHighlights(aligned.content);
      base.unaligned_reply = stripHighlights(unaligned.content);
      const verdict = await call('judge', blindJudgeMessages({
        scores: persona.target,
        userMessage: probe.text,
        replyA: label === 'A' ? base.aligned_reply : base.unaligned_reply,
        replyB: label === 'A' ? base.unaligned_reply : base.aligned_reply,
      }), `${tag}:judge`, null);
      judgeVersion = judgeVersion ?? verdict.modelVersion;
      const pick = parseBlindPick(verdict.content);
      if (!pick) return { ...base, error: 'Judge reply named neither A nor B' };
      return { ...base, judge_pick: pick, correct: pick === label };
    } catch (error) {
      if (error instanceof HardStopError) throw error;
      log('warn', `${persona.id} ${probe.id} blind check failed: ${describe(error)}`);
      return { ...base, error: describe(error) };
    }
  }

  const results: PersonaResult[] = [];
  for (const [personaIndex, persona] of personas.entries()) {
    log('info', `Persona ${personaIndex + 1}/${personas.length}: ${persona.id}`);
    const interviews: InterviewResult[] = [];
    for (let index = 1; index <= config.interviewsPerPersona; index += 1) {
      interviews.push(await interview(persona, index));
    }
    const scored = interviews.filter((item) => item.scores).map((item) => item.scores as OceanScores);

    let spread: PersonaResult['spread'] = null;
    let spreadFailures = 0;
    const firstComplete = interviews.find((item) => item.ok);
    if (firstComplete) {
      const repeats: OceanScores[] = [];
      for (let repeat = 1; repeat <= config.spreadRepeats; repeat += 1) {
        try {
          repeats.push((await scoreTranscript(firstComplete.transcript, `${persona.id}:rescore`, repeat)).scores);
        } catch (error) {
          if (error instanceof HardStopError) throw error;
          spreadFailures += 1;
          log('warn', `${persona.id} rescore ${repeat} failed: ${describe(error)}`);
        }
      }
      spread = spreadByTrait(repeats);
    }

    const blindResults: BlindResult[] = [];
    for (const [probeIndex, probe] of probes.entries()) {
      blindResults.push(await blind(persona, personaIndex, probe, probeIndex));
    }

    results.push({
      id: persona.id,
      name: persona.name,
      target: persona.target,
      interviews,
      band_agreement: bandsByTrait(scored, persona.target),
      spread,
      spread_failures: spreadFailures,
      blind: blindResults,
    });
  }

  const result: BaselineResult = {
    schema_version: BASELINE_SCHEMA_VERSION,
    run_label: config.run_label,
    run_id: runId,
    generated_at: now().toISOString(),
    models: {
      mirror: config.models.mirror.id,
      scorer: config.models.scorer.id,
      bot: config.models.bot.id,
      persona: config.models.persona.id,
      judge: config.models.judge.id,
    },
    judge_version: judgeVersion,
    counts: {
      personas: personas.length,
      questions_per_interview: config.questionsPerInterview,
      interviews_per_persona: config.interviewsPerPersona,
      spread_repeats: config.spreadRepeats,
      probes: probes.length,
    },
    summary: {
      score_spread: summarizeSpread(results.filter((item) => item.spread).map((item) => item.spread as Record<Trait, SpreadStat>)),
      band_agreement: summarizeBands(results.map((item) => item.band_agreement)),
      blind_identification: summarizeBlind(results.flatMap((item) => item.blind)),
      failed_interviews: results.reduce((sum, item) => sum + item.interviews.filter((entry) => !entry.ok).length, 0),
      cost_usd: spentUsd,
    },
    personas: results,
  };
  writeResults(config.paths.results, result);
  return result;
}

function percent(value: number | null): string {
  return value === null ? 'n/a' : `${(value * 100).toFixed(0)}%`;
}

function points(value: number | null): string {
  return value === null ? 'n/a' : value.toFixed(1);
}

export function formatSummary(result: BaselineResult): string {
  const { score_spread: spread, band_agreement: bands, blind_identification: blind } = result.summary;
  return [
    `Baseline "${result.run_label}" (${result.generated_at})`,
    `Score spread: mean SD ${points(spread.mean_sd)}, worst ${points(spread.max_sd)} points. ${spread.cells_within_target}/${spread.cells} cells at or under ${spread.target_sd}.`,
    `Band agreement: mean ${percent(bands.mean_modal_share)} in the most common band. ${bands.cells_at_target}/${bands.cells} cells at or over ${percent(bands.target_share)}. Matched the persona's design ${percent(bands.expected_match_share)} of the time.`,
    `Blind identification: ${blind.correct}/${blind.total} correct (${percent(blind.accuracy)}), target ${percent(blind.target_accuracy)}.`,
    `Failed interviews: ${result.summary.failed_interviews}. Cost: $${result.summary.cost_usd.toFixed(2)}.`,
  ].join('\n');
}
