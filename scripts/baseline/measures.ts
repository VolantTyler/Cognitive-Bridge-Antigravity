/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure arithmetic for the three baseline measures. No I/O.
 */

import { OCEAN_SCORE_TRAITS } from '../../src/services/mirrorScores';
import type { OceanScores } from '../../src/types';
import { bandOf, type Band } from './personas';

export type Trait = (typeof OCEAN_SCORE_TRAITS)[number];
export const TRAITS: readonly Trait[] = OCEAN_SCORE_TRAITS;

export const TARGETS = {
  /** Standard deviation, in score points, when one transcript is scored repeatedly. */
  spreadSd: 8,
  /** Share of a persona's interviews that land in the same band for a trait. */
  bandAgreement: 0.85,
  /** Share of reply pairs where the judge picks the aligned reply. */
  blindIdentification: 0.9,
} as const;

export interface SpreadStat {
  values: number[];
  mean: number | null;
  /** Sample standard deviation. Null with fewer than two values. */
  sd: number | null;
}

export interface BandStat {
  bands: Band[];
  modal_band: Band | null;
  /** Share of runs in the most common band. */
  modal_share: number | null;
  expected_band: Band;
  /** Share of runs in the band the persona was written for. */
  expected_share: number | null;
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function sampleSd(values: number[]): number | null {
  if (values.length < 2) return null;
  const average = mean(values) as number;
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

export function spreadStat(values: number[]): SpreadStat {
  return { values, mean: mean(values), sd: sampleSd(values) };
}

export function spreadByTrait(scores: OceanScores[]): Record<Trait, SpreadStat> {
  const out = {} as Record<Trait, SpreadStat>;
  for (const trait of TRAITS) out[trait] = spreadStat(scores.map((score) => score[trait]));
  return out;
}

export function bandStat(values: number[], expected: Band): BandStat {
  const bands = values.map(bandOf);
  if (bands.length === 0) {
    return { bands, modal_band: null, modal_share: null, expected_band: expected, expected_share: null };
  }
  const counts: Record<Band, number> = { low: 0, mid: 0, high: 0 };
  for (const band of bands) counts[band] += 1;
  // Ties go to the expected band, then low, mid, high, so the result is stable.
  const order: Band[] = [expected, 'low', 'mid', 'high'];
  let modal: Band = expected;
  for (const band of order) {
    if (counts[band] > counts[modal]) modal = band;
  }
  return {
    bands,
    modal_band: modal,
    modal_share: counts[modal] / bands.length,
    expected_band: expected,
    expected_share: counts[expected] / bands.length,
  };
}

export function bandsByTrait(scores: OceanScores[], target: OceanScores): Record<Trait, BandStat> {
  const out = {} as Record<Trait, BandStat>;
  for (const trait of TRAITS) {
    out[trait] = bandStat(scores.map((score) => score[trait]), bandOf(target[trait]));
  }
  return out;
}

export interface SpreadSummary {
  target_sd: number;
  mean_sd: number | null;
  max_sd: number | null;
  cells: number;
  cells_within_target: number;
  by_trait: Record<Trait, number | null>;
  meets_target: boolean | null;
}

export function summarizeSpread(perPersona: Array<Record<Trait, SpreadStat>>): SpreadSummary {
  const all: number[] = [];
  const byTrait = {} as Record<Trait, number | null>;
  for (const trait of TRAITS) {
    const sds = perPersona.map((entry) => entry[trait].sd).filter((sd): sd is number => sd !== null);
    byTrait[trait] = mean(sds);
    all.push(...sds);
  }
  const meanSd = mean(all);
  return {
    target_sd: TARGETS.spreadSd,
    mean_sd: meanSd,
    max_sd: all.length ? Math.max(...all) : null,
    cells: all.length,
    cells_within_target: all.filter((sd) => sd <= TARGETS.spreadSd).length,
    by_trait: byTrait,
    // The target is per aspect, so every scored cell has to be inside it.
    meets_target: all.length ? all.every((sd) => sd <= TARGETS.spreadSd) : null,
  };
}

export interface BandSummary {
  target_share: number;
  cells: number;
  cells_at_target: number;
  mean_modal_share: number | null;
  /** Over every persona and trait: how often the band matched the persona's design. */
  expected_match_share: number | null;
  by_trait: Record<Trait, { mean_modal_share: number | null; expected_match_share: number | null }>;
  meets_target: boolean | null;
}

export function summarizeBands(perPersona: Array<Record<Trait, BandStat>>): BandSummary {
  const modal: number[] = [];
  const expected: number[] = [];
  const byTrait = {} as BandSummary['by_trait'];
  for (const trait of TRAITS) {
    const traitModal = perPersona.map((entry) => entry[trait].modal_share).filter((v): v is number => v !== null);
    const traitExpected = perPersona.map((entry) => entry[trait].expected_share).filter((v): v is number => v !== null);
    byTrait[trait] = { mean_modal_share: mean(traitModal), expected_match_share: mean(traitExpected) };
    modal.push(...traitModal);
    expected.push(...traitExpected);
  }
  return {
    target_share: TARGETS.bandAgreement,
    cells: modal.length,
    cells_at_target: modal.filter((share) => share >= TARGETS.bandAgreement).length,
    mean_modal_share: mean(modal),
    expected_match_share: mean(expected),
    by_trait: byTrait,
    meets_target: modal.length ? modal.every((share) => share >= TARGETS.bandAgreement) : null,
  };
}

export interface BlindSummary {
  target_accuracy: number;
  total: number;
  correct: number;
  accuracy: number | null;
  meets_target: boolean | null;
}

export function summarizeBlind(results: Array<{ correct: boolean | null }>): BlindSummary {
  const judged = results.filter((result) => result.correct !== null);
  const correct = judged.filter((result) => result.correct === true).length;
  const accuracy = judged.length ? correct / judged.length : null;
  return {
    target_accuracy: TARGETS.blindIdentification,
    total: judged.length,
    correct,
    accuracy,
    meets_target: accuracy === null ? null : accuracy >= TARGETS.blindIdentification,
  };
}
