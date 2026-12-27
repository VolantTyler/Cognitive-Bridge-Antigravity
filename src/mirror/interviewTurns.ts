/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { parseMirrorScores } from '../services/mirrorScores';
import type { OceanScores } from '../types';

/**
 * The welcome message is question 1. Scores are valid only after the last
 * user answer. Question labels the model writes are not a source of truth.
 * The label in the welcome is: the app writes it, and it sets the length.
 */

export type InterviewLength = 5 | 10;
/** The quick interview, and the length of every interview saved before the full one existed. */
export const MIRROR_QUESTION_COUNT = 5;
export const FULL_QUESTION_COUNT = 10;

export interface TurnMessage {
  role: string;
  content?: string;
}

export interface MirrorTurn {
  turnIndex: number;
  isFinalTurn: boolean;
  /** The scoring call: JSON output at temperature 0. */
  scoring?: boolean;
}

const QUESTION_LABEL = /\(\s*Question\s+\d+\s*\/\s*\d+\s*\)/gi;

export function interviewLength(messages: TurnMessage[]): InterviewLength {
  const welcome = messages[0]?.role === "model" ? messages[0].content ?? "" : "";
  return /\(\s*Question\s+\d+\s*\/\s*10\s*\)/i.test(welcome) ? FULL_QUESTION_COUNT : MIRROR_QUESTION_COUNT;
}

export function userAnswerCount(messages: TurnMessage[]): number {
  return messages.filter((message) => (
    message.role === "user" && typeof message.content === "string" && message.content.trim().length > 0
  )).length;
}

/**
 * Question number for the model message at `index`.
 * Null once every answer precedes it: that reply is the scoring turn.
 */
export function questionNumberAt(messages: TurnMessage[], index: number): number | null {
  const priorAnswers = userAnswerCount(messages.slice(0, index));
  if (priorAnswers >= interviewLength(messages)) return null;
  return priorAnswers + 1;
}

/** Fields for the chat request that includes this many user answers. */
export function mirrorTurnFields(answerCount: number, length: InterviewLength = MIRROR_QUESTION_COUNT): MirrorTurn {
  return {
    turnIndex: answerCount,
    isFinalTurn: answerCount >= length,
  };
}

export function stripJsonScores(content: string): string {
  const index = content.indexOf("JSON_SCORES:");
  if (index === -1) return content;
  return content.slice(0, index).trimEnd();
}

/** Null for a missing block, the literal `<0-100>` placeholder, or any non-numeric or out-of-range score. */
export function parseScoreBlock(content: string): OceanScores | null {
  try {
    return parseMirrorScores(content);
  } catch {
    return null;
  }
}

/** Scores count only after the last user answer, including on restore. */
export function scoresReady(messages: TurnMessage[]): boolean {
  if (userAnswerCount(messages) < interviewLength(messages)) return false;
  const lastModel = [...messages].reverse().find((message) => message.role === "model");
  return Boolean(lastModel?.content && parseScoreBlock(lastModel.content));
}

export function stampQuestionLabel(
  content: string,
  questionNumber: number | null,
  length: InterviewLength = MIRROR_QUESTION_COUNT,
): string {
  if (questionNumber === null) {
    return content.replace(QUESTION_LABEL, "").replace(/[ \t]{2,}/g, " ").trimEnd();
  }
  const label = `(Question ${questionNumber}/${length})`;
  if (content.search(QUESTION_LABEL) !== -1) {
    return content.replace(QUESTION_LABEL, label);
  }
  const trimmed = content.trimEnd();
  return trimmed ? `${trimmed} ${label}` : label;
}

const NOTES_HEADING = /^[\s>*#_]*(internali[sz]ation|internal (scoring )?notes?|scoring notes?)\b/i;
const TRAIT_NOTE = /^\s*(?:[*\-•]\s*)?\**(openness|conscientiousness|extr[ao]version|agreeableness|neuroticism)\**\s*:/i;

/**
 * What the person may see of an interviewer reply. The prompt forbids scores
 * and notes. This removes them if the model writes them anyway.
 */
export function visibleInterviewerText(content: string): string {
  const kept: string[] = [];
  let inNotes = false;
  for (const line of stripJsonScores(content).split("\n")) {
    if (NOTES_HEADING.test(line)) {
      inNotes = true;
      continue;
    }
    // Bullets and blank lines under a notes heading belong to the notes.
    if (inNotes && /^\s*([*\-•]\s|$)/.test(line)) continue;
    inNotes = false;
    if (/bleed_risk/i.test(line) || TRAIT_NOTE.test(line)) continue;
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n");
}
