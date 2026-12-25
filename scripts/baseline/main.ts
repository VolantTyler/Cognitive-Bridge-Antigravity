/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { costUsd } from '../benchmark/cost';
import { ConfigError, HardStopError } from '../benchmark/errors';
import { createOpenRouterClient, redactSecret } from '../benchmark/openrouter';
import { MIRROR_QUESTION_COUNT } from '../../src/mirror/interviewTurns';
import { PROBES } from './bridge';
import { DEFAULT_BASELINE_CONFIG_PATH, loadBaselineConfig, type BaselineConfig, type Role } from './config';
import { PERSONAS } from './personas';
import { formatSummary, runBaseline } from './run';

/** Generous per-call prompt size for the estimate: the Mirror prompt plus a full transcript. */
export const DRY_RUN_PROMPT_TOKENS = 4000;

export interface DryRun {
  calls: Record<Role, number>;
  total_calls: number;
  upper_bound_usd: number;
}

/** No network. Assumes every call fills the output cap and that no call is retried. */
export function estimateBaseline(config: BaselineConfig, personaCount = PERSONAS.length, probeCount = PROBES.length): DryRun {
  const interviews = personaCount * config.interviewsPerPersona;
  const calls: Record<Role, number> = {
    persona: interviews * MIRROR_QUESTION_COUNT,
    // Four questions and one scoring turn per interview, plus the repeated scoring.
    mirror: interviews * MIRROR_QUESTION_COUNT + personaCount * config.spreadRepeats,
    bot: personaCount * probeCount * 2,
    judge: personaCount * probeCount,
  };
  let upper = 0;
  for (const role of Object.keys(calls) as Role[]) {
    upper += calls[role] * costUsd(DRY_RUN_PROMPT_TOKENS, config.maxOutputTokens, config.models[role]);
  }
  return { calls, total_calls: Object.values(calls).reduce((sum, count) => sum + count, 0), upper_bound_usd: upper };
}

export function formatDryRun(estimate: DryRun, config: BaselineConfig): string {
  return [
    `Baseline dry run: ${estimate.total_calls} calls, at most $${estimate.upper_bound_usd.toFixed(2)}.`,
    `  persona ${estimate.calls.persona} (${config.models.persona.id})`,
    `  mirror ${estimate.calls.mirror} (${config.models.mirror.id})`,
    `  bot ${estimate.calls.bot} (${config.models.bot.id})`,
    `  judge ${estimate.calls.judge} (${config.models.judge.id})`,
    `The run stops before any call that would pass $${config.hardStopUsd}.`,
  ].join('\n');
}

export interface MainIo {
  env: NodeJS.ProcessEnv;
  stdout: (message: string) => void;
  stderr: (message: string) => void;
}

export async function main(argv: string[], io?: Partial<MainIo>): Promise<number> {
  const env = io?.env ?? process.env;
  const stdout = io?.stdout ?? ((message: string) => console.log(message));
  const stderr = io?.stderr ?? ((message: string) => console.error(message));
  const secret = env.OPENROUTER_API_KEY ?? '';
  const report = (message: string) => stderr(redactSecret(message, secret));
  try {
    let dryRun = false;
    let configPath = DEFAULT_BASELINE_CONFIG_PATH;
    for (let index = 0; index < argv.length; index += 1) {
      const arg = argv[index];
      if (arg === '--dry-run') dryRun = true;
      else if (arg === '--config') {
        const value = argv[index + 1];
        if (!value) throw new ConfigError('--config requires a file path');
        configPath = value;
        index += 1;
      } else {
        throw new ConfigError('Usage: npm run baseline -- [--dry-run] [--config path]\nReads OPENROUTER_API_KEY from the environment. --dry-run makes no network calls.');
      }
    }
    const config = loadBaselineConfig(configPath);
    if (dryRun) {
      stdout(formatDryRun(estimateBaseline(config), config));
      return 0;
    }
    if (!secret.trim()) {
      report('OPENROUTER_API_KEY is not set. Export it before running the baseline. --dry-run does not need it.');
      return 1;
    }
    const client = createOpenRouterClient({ apiKey: secret, baseUrl: config.baseUrl });
    const result = await runBaseline({
      config,
      client,
      logger: (level, message) => report(`[${level}] ${message}`),
    });
    stdout(formatSummary(result));
    stdout(`Results written to ${config.paths.results}`);
    return 0;
  } catch (error) {
    report(redactSecret((error as Error).message, secret));
    return error instanceof HardStopError ? 3 : 1;
  }
}
