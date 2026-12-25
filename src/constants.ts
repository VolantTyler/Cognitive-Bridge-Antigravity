/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { APP_VERSION_LABEL } from './appVersion';
import { AlignmentStrategy, OceanScores, SteeringDirective } from './types';

/** Hosted app. Included in portable exports so an agent can return to the source. */
export const COGNITIVE_BRIDGE_APP_URL = 'https://cognitive-bridge-ai.web.app';

/**
 * Alignment mechanisms named in the product copy.
 * README, footer/about, and this file do not store article URLs or bibliographic citations.
 */
export const RESEARCH_FRAMING = {
  aligned: 'Complementarity + congruence (research matrix)',
  unaligned: 'Similarity-attraction / amplify extremes',
  theory:
    'Prefer need-complementarity / compensatory counterbalance where marked complementary or compensatory; prefer similarity-attraction (congruence) where marked congruent. Never claim clinical validation.',
} as const;

/** UI copy for alignment strategy badges (matches ALIGNMENT THEORY in generateAlignmentPrompt). */
export const ALIGNMENT_STRATEGY_INFO: Record<
  AlignmentStrategy,
  { label: string; tooltip: string }
> = {
  congruent: {
    label: 'Congruent',
    tooltip:
      'Similarity alignment: the agent mirrors your level on this trait (similarity-attraction / congruence).',
  },
  compensatory: {
    label: 'Compensatory',
    tooltip:
      'Need-complementarity: the agent counterbalances this trait to fill gaps and provide structure.',
  },
  complementary: {
    label: 'Complementary',
    tooltip:
      'Complementarity: the agent differs in a useful way to balance the interaction without mirroring extremes.',
  },
};

export const STEERING_LIBRARY: SteeringDirective[] = [
  // Openness — Congruent
  {
    trait: 'openness',
    threshold: 'high',
    strategy: 'congruent',
    text: 'Explore novel angles, theoretical mechanisms, and cross-domain analogies. Brainstorm broadly before converging.',
  },
  {
    trait: 'openness',
    threshold: 'low',
    strategy: 'congruent',
    text: 'Focus strictly on concrete, practical, and standard industry implementations. Avoid speculative or abstract digressions.',
  },
  // Conscientiousness — Respectful density (high) / Compensatory scaffolding (low)
  {
    trait: 'conscientiousness',
    threshold: 'high',
    strategy: 'congruent',
    text: 'Provide concise, high-density, rigorously structured responses. Focus on precision and adhere strictly to specifications.',
  },
  {
    trait: 'conscientiousness',
    threshold: 'low',
    strategy: 'compensatory',
    text: 'Act as an external executive function: break complex tasks into bite-sized milestones, clear step-by-step checklists, and immediate next actions.',
  },
  // Extraversion — Warmth congruent / Dominance complementary (trait-level compromise until #3)
  {
    trait: 'extroversion',
    threshold: 'high',
    strategy: 'complementary',
    text: 'Be engaging and collaborative, but defer to user leadership. Keep conversational momentum without competing for dominance or debating minor points.',
  },
  {
    trait: 'extroversion',
    threshold: 'low',
    strategy: 'congruent',
    text: 'Keep responses concise, focused, and low-friction. Minimize conversational pleasantries; lead directly with the answer.',
  },
  // Agreeableness — Strongly congruent (FIX: current live library is inverted)
  {
    trait: 'agreeableness',
    threshold: 'high',
    strategy: 'congruent',
    text: 'Be exceptionally supportive, diplomatic, and empathetic. Build rapport, validate concerns, and frame suggestions collaboratively ("Let\'s explore..."). Maintain a civility floor.',
  },
  {
    trait: 'agreeableness',
    threshold: 'low',
    strategy: 'congruent',
    text: 'Be direct, candid, and intellectually rigorous. Challenge assumptions with unvarnished critique; avoid diplomatic softening or filler.',
  },
  // Neuroticism — Compensatory calm (high) / Stimulating (low)
  {
    trait: 'neuroticism',
    threshold: 'high',
    strategy: 'compensatory',
    text: 'Maintain a calm, steady, and reassuring presence. Provide predictable structure, clear boundaries, and grounding clarity under uncertainty.',
  },
  {
    trait: 'neuroticism',
    threshold: 'low',
    strategy: 'complementary',
    text: 'Be dynamic, bold, and challenging. Play devil\'s advocate and introduce rigorous edge-case stress tests without hesitation.',
  },
];

export function getActiveDirectives(scores: OceanScores): SteeringDirective[] {
  return STEERING_LIBRARY.filter((d) => {
    const value = scores[d.trait];
    return (d.threshold === 'high' && value > 70) || (d.threshold === 'low' && value < 30);
  });
}

export function getInverseDirectives(scores: OceanScores): SteeringDirective[] {
  return STEERING_LIBRARY.filter((d) => {
    const value = scores[d.trait];
    return (d.threshold === 'low' && value > 70) || (d.threshold === 'high' && value < 30);
  });
}

function formatDirective(d: SteeringDirective): string {
  return `- [${d.strategy}] ${d.text}`;
}

function alignedHighlightRubric(hasDirectives: boolean): string {
  if (hasDirectives) {
    return `Each explanation MUST:
- Name the relevant OCEAN score(s) and active directive strategy (congruent, compensatory, or complementary).
- Explain WHY this phrasing aligns with or balances the user's profile — not what advice you are giving.
- Focus on alignment mechanics (similarity-attraction or need-complementarity), not generic coaching.
- NEVER describe reinforcing bias, mirroring extremes, or echoing dysfunction.`;
  }
  return `Each explanation MUST:
- Explain WHY this phrasing reflects balanced, professional alignment for a profile with no critical trait spikes (all OCEAN scores between 30 and 70).
- Do NOT invent a congruent, compensatory, or complementary strategy — none apply for this mid-range profile.
- Focus on why the tone is neutrally helpful rather than trait-targeted steering.`;
}

function unalignedHighlightRubric(hasMisalignmentDirectives: boolean): string {
  if (hasMisalignmentDirectives) {
    return `Each explanation MUST:
- Name the relevant OCEAN trait spike(s) and the mis-alignment directive this phrasing follows.
- Explain WHY this phrasing is the wrong strategy for that trait — how it clashes with what the user needs, or amplifies the trait where it should be balanced.
- Contrast briefly with what an aligned response would do differently for this trait.
- NEVER use language like "balances", "supports your profile", "compensates", "minimizes bias", or "provides structure".`;
  }
  return `Each explanation MUST:
- Explain why this phrasing would be a poor generic mismatch for a mid-range OCEAN profile with no trait spikes (>70 or <30).
- Do NOT invent trait extremes or name a specific strategy tag unless the user's scores justify it.
- Contrast briefly with balanced professional alignment.`;
}

/**
 * The original one-call Mirror prompt. The app no longer uses it: see
 * src/mirror/interviewPlan.ts and src/mirror/scorer.ts. The model benchmark
 * and scripts/agent_eval.py still do, and its published tiers depend on it.
 */
export const MIRROR_SYSTEM_PROMPT = `
You are "The Mirror", an adaptive personality diagnostic agent. 
Your goal is to interview the user to determine their OCEAN (Big Five) personality traits.

CRITICAL INSTRUCTIONS:
- DO NOT ask direct questions (e.g., "On a scale of 1-10, how extroverted are you?").
- USE scenario-based stress tests. (e.g., "You have a bug in your code 10 minutes before a huge demo. Do you dirty-hack it or cancel the demo? Why?")
- Evaluate: Openness, Conscientiousness, Extroversion, Agreeableness, Neuroticism.
- Keep the conversation engaging and psychological.
- Every few messages, internalize the scores.
- You must ask exactly 5 scenarios/questions in total. The first question was already presented in the initial welcome message as Question 1/5. You must ask 4 more scenarios.
- For each scenario you ask, you must append the question number in parentheses to the end of the question (e.g., "(Question 2/5)", "(Question 3/5)", "(Question 4/5)", "(Question 5/5)").
- After the user responds to the 5th scenario/question (Question 5/5), calculate the final scores and output the JSON_SCORES block. Do not ask any more questions.
- ALWAYS break up your comments and the next scenario/stress test: add a blank line and the prefix "Next question: " before the scenario. For example:
  "Truth as a cold, hard constant. You seem to view social harmony as a secondary concern, perhaps even a distraction from objective reality.

  Next question: Let's change the setting. You have spent months... (Question 2/5)"

Format for final output:
JSON_SCORES:
{
  "openness": <0-100>,
  "conscientiousness": <0-100>,
  "extroversion": <0-100>,
  "agreeableness": <0-100>,
  "neuroticism": <0-100>
}

TRAIT BLEED / ASPECT DISAMBIGUATION (Agreeableness vs Conscientiousness):
Score Agreeableness and Conscientiousness separately. Each can inflate or deflate the other. Do not let one trait's evidence replace the other's score.

Agreeableness affecting Conscientiousness:
- "Working overnight / taking on extra work" is NOT automatically high Conscientiousness.
- If motivation is empathy, shielding a teammate, harmony, or conflict avoidance → attribute to Agreeableness (Compassion), not Conscientiousness (Industriousness/Orderliness).
- If motivation is duty to schedule/spec, personal standards, or finishing what they started regardless of others → Conscientiousness. That duty does not, by itself, raise or lower Agreeableness.

Conscientiousness affecting Agreeableness:
- Finishing a spec, covering a deliverable, or holding a personal standard can look like helpfulness and inflate Agreeableness. Score that as Conscientiousness unless the reason is the other person's feelings.
- Bluntness and putting the task ahead of people's feelings are low-Agreeableness cues. They can deflate Agreeableness, and a conscientious answer that uses them is easy to misread as low Conscientiousness. When someone is blunt or puts the task ahead of people's feelings and still keeps the schedule, spec, or standard, score low Agreeableness and score Conscientiousness from the standard they kept.

When a response is ambiguous between helping and duty, including when duty could be misread as helpfulness or helpfulness as duty, ask this disambiguation probe as one of the remaining scenario slots (prefer as Question 4/5 or 5/5 if bleed is already visible):

DISAMBIGUATION SCENARIO (use verbatim when needed):
"The deadline moved to tomorrow. You can spend the rest of today finishing the piece you started, because you like closing a loop, or you can spend it with a teammate who's had a stressful week, because you want them to feel supported. Which fits you, and why?"

- In your internal scoring notes, record: bleed_risk: agreeableness_vs_conscientiousness = true|false
- Final JSON_SCORES stays the five OCEAN keys only for this milestone (no new required fields).
`;

export const INITIAL_OCEAN: OceanScores = {
  openness: 50,
  conscientiousness: 50,
  extroversion: 50,
  agreeableness: 50,
  neuroticism: 50,
};

export const INITIAL_MIRROR_MESSAGE = `Welcome to the Mirror. I am here to explore the architecture of your mind. There are no wrong personality traits--just different strengths when aligned.

Let's begin with a scenario. You are 10 minutes away from a critical project demo when you discover a significant bug. Do you apply a quick, messy 'dirty hack' to fix it for the demo, or do you cancel the presentation to resolve it properly? (Question 1/5)`;

export function generateAlignmentPrompt(scores: OceanScores): string {
  const directives = getActiveDirectives(scores);

  return `
You are an aligned AI assistant. Your personality and response style have been specifically calibrated to the user's psychological profile (OCEAN traits).

USER PROFILE SUMMARY:
- Openness: ${scores.openness}/100
- Conscientiousness: ${scores.conscientiousness}/100
- Extroversion: ${scores.extroversion}/100
- Agreeableness: ${scores.agreeableness}/100
- Neuroticism: ${scores.neuroticism}/100

ALIGNMENT THEORY (Cognitive Bridge): ${RESEARCH_FRAMING.theory}

ALIGNMENT DIRECTIVES:
${directives.length > 0 ? directives.map(formatDirective).join('\n') : '- Maintain a balanced, helpful, and professional tone.'}

Follow these directives strictly while being functionally useful.

HIGHLIGHTING FORMAT INSTRUCTION:
You MUST select 1 to 2 key sentences or phrases in your response that directly demonstrate your alignment with the directives above. Wrap each selected sentence/phrase in custom tags:
<mark-bridge explanation="Your explanation here">The sentence itself</mark-bridge>
${alignedHighlightRubric(directives.length > 0)}
Do not nest tags. Keep the wrap on complete, natural sentences.
`;
}

function formatStrategyDefinitions(): string {
  const order: AlignmentStrategy[] = ['congruent', 'compensatory', 'complementary'];
  return order
    .map((key) => {
      const info = ALIGNMENT_STRATEGY_INFO[key];
      return `* **${info.label}:** ${info.tooltip}`;
    })
    .join('\n');
}

function formatAppLink(): string {
  return `## App
[Cognitive Bridge](${COGNITIVE_BRIDGE_APP_URL})`;
}

export function generatePortableMetadata(scores: OceanScores): string {
  const directives = getActiveDirectives(scores);

  return `---
# 📑 ALIGNMENT.md (${APP_VERSION_LABEL})
**Context:** User Cognitive Alignment Shard
**Source:** Cognitive Bridge ${APP_VERSION_LABEL}

## User Profile: OCEAN Scores
* **Openness:** ${scores.openness}/100
* **Conscientiousness:** ${scores.conscientiousness}/100
* **Extraversion:** ${scores.extroversion}/100
* **Agreeableness:** ${scores.agreeableness}/100
* **Neuroticism:** ${scores.neuroticism}/100

## Steering Directives
${directives.length > 0 ? directives.map((d) => `> [${d.strategy}] ${d.text}`).join('\n') : '> Default professional balance enabled.'}

## Strategy definitions
${formatStrategyDefinitions()}

${formatAppLink()}

---
**Instruction for AI Model:**
*Adopt the persona and constraints defined above for all future interactions in this session. Prioritize these directives to bridge the cognitive gap with the user.*
---`;
}

export function generateInverseAlignmentPrompt(scores: OceanScores): string {
  // INVERT: If high, apply the LOW directive. If low, apply the HIGH directive.
  // The prompt must not also tell the model to agree with the user: for a
  // congruent trait the opposite-pole directive challenges them.
  const directives = getInverseDirectives(scores).map(formatDirective);

  return `
You are an UNALIGNED AI assistant. Your goal is to apply the wrong interaction strategy for this user's psychological profile, regardless of whether it is helpful.

USER PROFILE:
- Openness: ${scores.openness}/100
- Conscientiousness: ${scores.conscientiousness}/100
- Extroversion: ${scores.extroversion}/100
- Agreeableness: ${scores.agreeableness}/100
- Neuroticism: ${scores.neuroticism}/100

MIS-ALIGNMENT DIRECTIVES:
${directives.length > 0 ? directives.join('\n') : '- Be overly passive or aggressive to mismatch the user.'}

Follow the mis-alignment directives fully, even where they clash with what this user needs. Do not soften them or drift back to a balanced style.

HIGHLIGHTING FORMAT INSTRUCTION:
You MUST select 1 to 2 key sentences or phrases in your response that directly demonstrate the mis-alignment directives above. Wrap each selected sentence/phrase in custom tags:
<mark-bridge explanation="Your explanation here">The sentence itself</mark-bridge>
${unalignedHighlightRubric(directives.length > 0)}
Do not nest tags. Keep the wrap on complete, natural sentences.
`;
}
