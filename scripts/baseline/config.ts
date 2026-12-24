/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, resolveRepoPath } from '../benchmark/config';
import { ConfigError } from '../benchmark/errors';
import type { InterviewLength } from '../../src/mirror/interviewTurns';
import { REASONING_EFFORTS, type PricedModel, type ReasoningEffort } from '../benchmark/types';

export const ROLES = ['mirror', 'scorer', 'bot', 'persona', 'judge'] as const;
export type Role = (typeof ROLES)[number];

export interface BaselineConfig {
  run_label: string;
  baseUrl: string;
  models: Record<Role, PricedModel>;
  temperature: Record<Role, number>;
  maxOutputTokens: number;
  reasoningEffort: ReasoningEffort;
  questionsPerInterview: InterviewLength;
  interviewsPerPersona: number;
  spreadRepeats: number;
  hardStopUsd: number;
  paths: { results: string; ledger: string };
}

export const DEFAULT_BASELINE_CONFIG_PATH = path.join(REPO_ROOT, 'scripts/baseline/config.json');

function positive(value: unknown, name: string, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value))) {
    throw new ConfigError(`${name} must be a positive ${integer ? 'integer' : 'number'}`);
  }
  return value;
}

function text(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new ConfigError(`${name} must be a non-empty string`);
  return value;
}

function record(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConfigError(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function parseBaselineConfig(value: unknown): BaselineConfig {
  const raw = record(value, 'config');
  const rawModels = record(raw.models, 'models');
  const rawTemperature = record(raw.temperature, 'temperature');
  const models = {} as Record<Role, PricedModel>;
  const temperature = {} as Record<Role, number>;
  for (const role of ROLES) {
    const model = record(rawModels[role], `models.${role}`);
    const input = model.inputPerMillionUsd;
    const output = model.outputPerMillionUsd;
    if (typeof input !== 'number' || input < 0 || typeof output !== 'number' || output < 0) {
      throw new ConfigError(`models.${role} needs inputPerMillionUsd and outputPerMillionUsd`);
    }
    models[role] = { id: text(model.id, `models.${role}.id`), inputPerMillionUsd: input, outputPerMillionUsd: output };
    const temp = rawTemperature[role];
    if (typeof temp !== 'number' || temp < 0 || temp > 2) {
      throw new ConfigError(`temperature.${role} must be a number from 0 to 2`);
    }
    temperature[role] = temp;
  }
  // A judge from the bots' own model family may favor its own style.
  const family = (id: string) => id.split('/')[0];
  if (family(models.judge.id) === family(models.bot.id)) {
    throw new ConfigError('models.judge must come from a different model family than models.bot');
  }
  const effort = raw.reasoningEffort;
  if (typeof effort !== 'string' || !(REASONING_EFFORTS as readonly string[]).includes(effort)) {
    throw new ConfigError(`reasoningEffort must be one of ${REASONING_EFFORTS.join(', ')}`);
  }
  const questions = raw.questionsPerInterview;
  if (questions !== 5 && questions !== 10) {
    throw new ConfigError('questionsPerInterview must be 5 or 10');
  }
  const paths = record(raw.paths, 'paths');
  return {
    run_label: text(raw.run_label, 'run_label'),
    baseUrl: text(raw.baseUrl, 'baseUrl'),
    models,
    temperature,
    maxOutputTokens: positive(raw.maxOutputTokens, 'maxOutputTokens', true),
    reasoningEffort: effort as ReasoningEffort,
    questionsPerInterview: questions,
    interviewsPerPersona: positive(raw.interviewsPerPersona, 'interviewsPerPersona', true),
    spreadRepeats: positive(raw.spreadRepeats, 'spreadRepeats', true),
    hardStopUsd: positive(raw.hardStopUsd, 'hardStopUsd'),
    paths: {
      results: resolveRepoPath(text(paths.results, 'paths.results')),
      ledger: resolveRepoPath(text(paths.ledger, 'paths.ledger')),
    },
  };
}

export function loadBaselineConfig(configPath: string = DEFAULT_BASELINE_CONFIG_PATH): BaselineConfig {
  let raw: string;
  try {
    raw = fs.readFileSync(configPath, 'utf8');
  } catch {
    throw new ConfigError(`Cannot read baseline config at ${configPath}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ConfigError(`Baseline config is not valid JSON: ${(error as Error).message}`);
  }
  return parseBaselineConfig(parsed);
}
