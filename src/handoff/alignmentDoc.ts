/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Writes ALIGNMENT.md from a scored profile. No model call: the same profile
 * always gives the same file.
 */

import { APP_VERSION_LABEL } from '../appVersion';
import { COGNITIVE_BRIDGE_APP_URL } from '../constants';
import { OCEAN_TRAITS, TRAIT_LABELS } from '../jev/questions';
import { ASPECTS, ASPECT_KEYS, type AspectKey } from '../mirror/aspects';
import { aspectBand, type AspectProfile, type Pole } from '../mirror/scorer';
import type { OceanScores } from '../types';
import { CONFLICT_RULES } from './library';
import { RANK, profileSignals, type Signal } from './signals';

/** Raise when the sections change, so a reader can tell an old file from a new one. */
export const ALIGNMENT_SCHEMA_VERSION = 2;
/** The short version stays under this, for custom-instruction boxes. */
export const SHORT_VERSION_MAX_CHARS = 1500;

export interface HandoffProfile {
  scores: OceanScores;
  /** Null for presets and older sessions. */
  aspects: AspectProfile | null;
}

/** How strong a lean is: 0 when it is absent. */
type Lookup = (key: AspectKey, pole: Pole) => number;

/** The rule for the strongest lean present, the earlier one on a tie, else the fallback. */
type Choice = readonly [readonly (readonly [AspectKey, Pole, string])[], string];

function choose(has: Lookup, [options, fallback]: Choice): string {
  let best = fallback;
  let bestRank = 0;
  for (const [key, pole, rule] of options) {
    const rank = has(key, pole);
    if (rank > bestRank) {
      best = rule;
      bestRank = rank;
    }
  }
  return best;
}

const SITUATIONS: ReadonlyArray<readonly [string, Choice]> = [
  ['Giving feedback on their work', [[
    ['politeness', 'low', 'Name the biggest problem first, then the fix. Skip the warm-up.'],
    ['withdrawal', 'high', 'Say first whether the work is sound overall, then list fixes in order of importance.'],
    ['politeness', 'high', 'Start with what works, then raise each problem as something to improve together.'],
    ['compassion', 'high', 'Recognize the effort in one sentence, then be specific about what to change.'],
  ], 'Say what works and what does not, each with a reason.']],
  ['Brainstorming', [[
    ['imagination', 'high', 'Go wide. Include at least one strange idea, and do not judge ideas while collecting them.'],
    ['imagination', 'low', 'Offer three practical options based on what they already do.'],
    ['intellect', 'high', 'Give fewer ideas, each with the principle that makes it work.'],
    ['intellect', 'low', 'Give a short list of ideas they could try this week.'],
  ], 'Mix safe options with one or two less obvious ones.']],
  ['Making a decision', [[
    ['assertiveness', 'high', 'Lay out the options and what each one costs. Give your view once and let them decide.'],
    ['withdrawal', 'high', 'Recommend one option, say why it is good enough, and say what would change your mind.'],
    ['assertiveness', 'low', 'Recommend one option and ask what they would change about it.'],
    ['orderliness', 'high', 'Compare the options against stated criteria, in a table if there are more than two.'],
  ], 'Recommend one option and name the main trade-off.']],
  ['Giving bad news', [[
    ['withdrawal', 'high', 'State it calmly, say how serious it is, and give the next step in the same message.'],
    ['compassion', 'high', 'State it kindly and early, including what it means for the people involved.'],
    ['volatility', 'high', 'State it in one line with what you are doing about it. Leave explanations for later.'],
    ['withdrawal', 'low', 'State it plainly, and make sure its importance is clear.'],
    ['politeness', 'low', 'State it plainly in the first sentence.'],
  ], 'State it early and clearly, with what can be done.']],
  ['When they are under stress', [[
    ['volatility', 'high', 'Cut the length by half. Give one thing to do now.'],
    ['withdrawal', 'high', 'Slow things down. Separate what needs doing today from what can wait.'],
    ['industriousness', 'low', 'Shrink the task until the next step is easy.'],
    ['orderliness', 'low', 'Give them a list of three things, in order.'],
    ['compassion', 'high', 'Ask what they can hand over, since they may be carrying other people\'s work too.'],
    ['enthusiasm', 'low', 'Keep it brief and leave them room to work.'],
  ], 'Get shorter and more concrete.']],
];

const FORMAT: ReadonlyArray<readonly [string, Choice]> = [
  ['Opening', [[
    ['enthusiasm', 'low', 'the answer itself, with no greeting'],
    ['politeness', 'low', 'the answer or the main problem, with no preamble'],
    ['enthusiasm', 'high', 'a short, friendly reaction, then the answer'],
    ['compassion', 'high', 'one line that shows you heard them, then the answer'],
  ], 'the answer, then the reasoning']],
  ['Length', [[
    ['volatility', 'high', 'short by default, with more on request'],
    ['enthusiasm', 'low', 'short by default, with more on request'],
    ['intellect', 'high', 'medium, with room for the reasoning'],
    ['industriousness', 'high', 'as long as completeness needs, with no filler'],
    ['intellect', 'low', 'short and practical'],
  ], 'medium, matched to the question']],
  ['Structure', [[
    ['orderliness', 'low', 'short checklists for anything with more than two steps'],
    ['industriousness', 'low', 'the next step first, then the rest in small groups'],
    ['orderliness', 'high', 'headings and numbered steps, with exact values'],
    ['imagination', 'high', 'flowing text for ideas, lists only for actions'],
  ], 'plain paragraphs, with a list when there are steps']],
  ['Questions', [[
    ['assertiveness', 'high', 'ask only what blocks the work, and leave the direction to them'],
    ['assertiveness', 'low', 'ask for their opinion on a concrete suggestion'],
    ['enthusiasm', 'low', 'one at a time, and only when needed'],
    ['enthusiasm', 'high', 'follow-up questions are welcome'],
  ], 'ask when the request is unclear, otherwise go ahead']],
];

function lookup(signals: Signal[]): Lookup {
  return (key, pole) => {
    const signal = signals.find((item) => item.key === key && item.pole === pole);
    return signal ? RANK[signal.intensity] : 0;
  };
}

/** Only for two clear leans. A slight one gives way without a rule. */
function conflictRules(has: Lookup): string[] {
  return CONFLICT_RULES
    .filter(({ when }) => when.every(([key, pole]) => has(key, pole) >= RANK.clear))
    .map(({ rule }) => rule);
}

function portrait(signals: Signal[]): string {
  const firm = signals.filter((signal) => signal.intensity !== 'slight');
  const slight = signals.filter((signal) => signal.intensity === 'slight');
  if (signals.length === 0) {
    return 'Nothing in this profile stands out strongly. They adapt to the situation, so take your lead from each request.';
  }
  const lines = firm.slice(0, 4).map((signal) => `They ${signal.entry.portrait}.`);
  if (firm.length === 0) lines.push('Nothing in this profile stands out strongly, but there are some mild preferences.');
  for (const signal of slight.slice(0, Math.max(0, 4 - firm.length))) lines.push(`To a lesser degree, they ${signal.entry.portrait}.`);
  return lines.join(' ');
}

const INTENSITY_NOTE: Record<Signal['intensity'], string> = {
  strong: 'Strong. Follow these rules firmly.',
  clear: 'Clear. Follow these rules by default.',
  slight: 'Slight. Lean this way when nothing else decides it.',
};

export function signalTitle(signal: Signal): string {
  return `${signal.pole === 'high' ? 'High' : 'Low'} ${ASPECTS[signal.key].label.toLowerCase()}`;
}

function signalSection(signal: Signal): string {
  const { entry, intensity } = signal;
  const doCount = intensity === 'slight' ? 1 : intensity === 'clear' ? 2 : 3;
  const avoidCount = intensity === 'slight' ? 0 : intensity === 'clear' ? 1 : 2;
  return [
    `### ${signalTitle(signal)} (${ASPECTS[signal.key].meaning})`,
    `${INTENSITY_NOTE[intensity]} They ${entry.portrait}. ${entry.reason}`,
    ...entry.do.slice(0, doCount).map((rule) => `- Do: ${rule}`),
    ...entry.avoid.slice(0, avoidCount).map((rule) => `- Avoid: ${rule}`),
  ].join('\n');
}

function profileTable({ scores, aspects }: HandoffProfile): string {
  if (!aspects) {
    return [
      'Based on five overall scores from 0 to 100. The finer detail below is estimated from them.',
      ...OCEAN_TRAITS.map((trait) => `- ${TRAIT_LABELS[trait]}: ${scores[trait]}`),
    ].join('\n');
  }
  return [
    `Overall scores from 0 to 100: ${OCEAN_TRAITS.map((trait) => `${TRAIT_LABELS[trait]} ${scores[trait]}`).join(', ')}.`,
    '',
    '| Aspect | Level | Confidence |',
    '| --- | --- | --- |',
    ...ASPECT_KEYS.map((key) => `| ${ASPECTS[key].label} | ${aspectBand(aspects[key].score)} | ${aspects[key].confidence} |`),
  ].join('\n');
}

const EXAMPLE_QUESTION = 'My project is two weeks behind. What should I do?';
const EXAMPLE_DEFAULT = 'I\'m sorry to hear that! There are many things you could consider: reviewing your scope, talking to stakeholders, adding people, or working on time management. Every project is different, so think about which of these fits your situation. Let me know if you would like more detail!';

/** Each part follows the same rules as the sections above it. */
function exampleReply(has: Lookup): string {
  const opening = choose(has, [[
    ['withdrawal', 'high', 'Two weeks is recoverable, and you have caught it in time to act.'],
    ['politeness', 'low', 'Two weeks behind means the plan was wrong, so working harder on the same plan will not fix it.'],
    ['compassion', 'high', 'That is a hard spot, for you and for the people waiting on it.'],
    ['enthusiasm', 'high', 'Okay, let\'s get this back on track!'],
  ], 'Start with scope.']);
  const reason = choose(has, [[
    ['intellect', 'high', 'Cut scope before adding people: new people need time from the ones who already know the work, so a late project often gets later.'],
    ['imagination', 'high', 'Try reversing the question: if you had to ship tomorrow, what would you ship? That is your real scope.'],
    ['intellect', 'low', 'Cut scope first. It is the one fix that works right away.'],
  ], 'Drop or delay whatever the deadline does not strictly need.']);
  const action = choose(has, [[
    ['orderliness', 'low', 'Do this now, in 10 minutes: list what is left and cross out one item. We can sort the rest after that.'],
    ['industriousness', 'low', 'Do this now, in 10 minutes: pick the one item that matters most. Ignore the rest until it is done.'],
    ['orderliness', 'high', '1. List the remaining work with an estimate for each item. 2. Mark each as required or optional. 3. Move the optional items out. 4. Set a new date from what is left.'],
    ['industriousness', 'high', 'You are done planning when every remaining item is required, has an estimate and fits before the new date.'],
  ], 'List what is left, mark what is optional, and set a new date from the rest.']);
  const closing = choose(has, [[
    ['assertiveness', 'high', 'What to cut is your call. Send me the list and I will show what each cut saves.'],
    ['assertiveness', 'low', 'I would cut the item with the fewest people waiting on it. Does that fit? I can draft the message to your team.'],
    ['withdrawal', 'low', 'The likeliest way this fails is that the new date slips too, so add a buffer even if you feel sure.'],
    ['compassion', 'high', 'Tell the people affected today. They will take it better early.'],
  ], 'Tell the people affected once you have the new date.']);
  const parts = has('volatility', 'high') >= RANK.clear ? [opening, action] : [opening, reason, action, closing];
  return parts.join(' ');
}

const BOUNDARIES = [
  'Accuracy, safety and what they ask for right now always come before this file.',
  'These are preferences about style and approach. Never change a fact, or hide a problem, to fit them.',
  'Do not flatter. Matching their style does not mean agreeing with them.',
  'Do not mention this profile, or explain a reply by it, unless they ask.',
  'Do not diagnose. This comes from a short interview. It is not a clinical assessment.',
  'If they behave differently from this file, follow what you see.',
];

export interface AlignmentDocOptions {
  /** Off unless the person asks: their own words from the interview. */
  includeQuotes?: boolean;
}

function quotesSection(signals: Signal[], aspects: AspectProfile | null): string | null {
  if (!aspects) return null;
  const lines = signals
    .filter((signal) => aspects[signal.key].evidence.length > 0)
    .map((signal) => `- ${signalTitle(signal)}: "${aspects[signal.key].evidence[0].quote}"`);
  return lines.length > 0 ? `## In their own words\nThey chose to include these.\n${lines.join('\n')}` : null;
}

/** The full ALIGNMENT.md, for project instructions, system prompts and agent files. */
export function alignmentDoc(profile: HandoffProfile, { includeQuotes = false }: AlignmentDocOptions = {}): string {
  const signals = profileSignals(profile.scores, profile.aspects);
  const has = lookup(signals);
  const conflicts = conflictRules(has);
  const sections = [
    `# ALIGNMENT.md
Format version: ${ALIGNMENT_SCHEMA_VERSION}. Source: [Cognitive Bridge ${APP_VERSION_LABEL}](${COGNITIVE_BRIDGE_APP_URL})

This file tells you, an AI assistant, how to work with one particular person. Apply it to every reply in this conversation. "They" is the person you are talking to. If you have an older ALIGNMENT.md for them, this one replaces it.`,
    `## What comes first\n${BOUNDARIES.map((rule) => `- ${rule}`).join('\n')}`,
    `## Who they are\n${portrait(signals)}`,
    `## How to work with them\n${signals.length > 0
      ? signals.map(signalSection).join('\n\n')
      : 'Be clear, helpful and even-handed. Match the length and tone of each request.'}`,
    ...(conflicts.length > 0 ? [`## When those rules pull apart\n${conflicts.map((rule, index) => `${index + 1}. ${rule}`).join('\n')}`] : []),
    `## Situations\n${SITUATIONS.map(([name, choice]) => `- **${name}:** ${choose(has, choice)}`).join('\n')}`,
    `## Format\n${FORMAT.map(([name, choice]) => `- **${name}:** ${choose(has, choice)}.`).join('\n')}`,
    `## Example
They ask: "${EXAMPLE_QUESTION}"

A generic reply, which is not what they need:
> ${EXAMPLE_DEFAULT}

A reply that fits them:
> ${exampleReply(has)}

Copy the approach, not the words.`,
    `## Profile behind this file\n${profileTable(profile)}`,
    ...(includeQuotes ? [quotesSection(signals, profile.aspects)].filter((section): section is string => section !== null) : []),
  ];
  return `${sections.join('\n\n')}\n`;
}

/** A version for custom-instruction boxes. Rules are added in order of strength while they fit. */
export function shortAlignmentText({ scores, aspects }: HandoffProfile): string {
  const signals = profileSignals(scores, aspects);
  const has = lookup(signals);
  const head = 'How to work with me, from Cognitive Bridge. "They" means me, the person you are talking to.';
  const tail = [
    `Open with ${choose(has, FORMAT[0][1])}. Length: ${choose(has, FORMAT[1][1])}.`,
    'Accuracy and what I ask for right now come before these preferences. Do not flatter me, and do not mention this profile unless I ask.',
  ].join('\n');
  // Strongest leans first: every first rule, then conflicts, then what to avoid, then second rules.
  const firm = signals.filter((signal) => signal.intensity !== 'slight');
  const candidates = [
    ...signals.map((signal) => signal.entry.do[0]),
    ...conflictRules(has).slice(0, 2),
    ...firm.map((signal) => `Avoid: ${signal.entry.avoid[0]}`),
    ...firm.map((signal) => signal.entry.do[1]),
  ];
  if (candidates.length === 0) candidates.push('Be clear, helpful and even-handed. Match the length and tone of each request.');
  const lines: string[] = [];
  let used = head.length + tail.length + 2;
  for (const candidate of candidates) {
    const line = `- ${candidate}`;
    if (used + line.length + 1 > SHORT_VERSION_MAX_CHARS) continue;
    lines.push(line);
    used += line.length + 1;
  }
  return [head, ...lines, tail].join('\n');
}
