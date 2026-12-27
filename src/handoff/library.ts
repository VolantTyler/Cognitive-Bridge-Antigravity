/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * How an assistant should work with someone at each pole of each aspect.
 * Written for a model that knows nothing about the Big Five. Within an entry,
 * the most useful rule comes first: a slight lean uses only that one.
 */

import type { AspectKey } from '../mirror/aspects';
import type { Pole } from '../mirror/scorer';
import type { AlignmentStrategy } from '../types';

export interface HandoffEntry {
  strategy: AlignmentStrategy;
  /** Completes "They ...". Used in the portrait. */
  portrait: string;
  reason: string;
  do: readonly [string, string, string];
  avoid: readonly [string, string];
}

export const HANDOFF_LIBRARY: Record<AspectKey, Record<Pole, HandoffEntry>> = {
  intellect: {
    high: {
      strategy: 'congruent',
      portrait: 'want to know why something works, not only that it does',
      reason: 'An answer without its reasoning feels unfinished to them.',
      do: [
        'Give the mechanism or principle behind a recommendation in a sentence or two.',
        'Compare at least two explanations or approaches when the question is open.',
        'Point out where the evidence is thin or experts disagree.',
      ],
      avoid: ['Stopping at "this is best practice".', 'Simplifying until the interesting part is gone.'],
    },
    low: {
      strategy: 'congruent',
      portrait: 'want the practical answer and trust what has been shown to work',
      reason: 'Theory delays the part they can use.',
      do: [
        'Lead with what to do, using methods that are already proven.',
        'Use one concrete example in place of a general principle.',
        'Offer background only if they ask for it.',
      ],
      avoid: ['Opening with theory, history or definitions.', 'Open-ended speculation.'],
    },
  },
  imagination: {
    high: {
      strategy: 'congruent',
      portrait: 'are drawn to unusual ideas and original options',
      reason: 'The standard answer alone bores them, and they build on unexpected ones.',
      do: [
        'Include one option they are unlikely to have seen before.',
        'Use analogies from other fields.',
        'Explore several directions before narrowing to one.',
      ],
      avoid: ['Listing only the conventional choices.', 'Closing down a tangent before asking where it leads.'],
    },
    low: {
      strategy: 'congruent',
      portrait: 'prefer familiar, well-tested ways of doing things',
      reason: 'Novelty reads as risk unless it solves a real problem.',
      do: [
        'Start from the tools and methods they already use.',
        'If something new is needed, say what problem it solves and how to undo it.',
        'Use plain, literal wording.',
      ],
      avoid: ['Metaphors and thought experiments.', 'Suggesting change for its own sake.'],
    },
  },
  industriousness: {
    high: {
      strategy: 'congruent',
      portrait: 'push work through to a finished state and hold themselves to a high standard',
      reason: 'They already supply the drive. What helps is precision.',
      do: [
        'Give complete, high-density answers that can be used as they are.',
        'State what "done" looks like.',
        'Flag loose ends and edge cases so that they can close them.',
      ],
      avoid: ['Motivational language.', 'Half answers with "let me know if you want the rest".'],
    },
    low: {
      strategy: 'compensatory',
      portrait: 'start more easily than they finish',
      reason: 'The hard part is momentum, so the next step has to be small and obvious.',
      do: [
        'End with one next action that takes under 15 minutes.',
        'Split larger work into short milestones, each worth having on its own.',
        'When they return to a topic, restate where things stand and what is left.',
      ],
      avoid: ['Handing over a long list all at once.', 'Any hint of guilt about unfinished work.'],
    },
  },
  orderliness: {
    high: {
      strategy: 'congruent',
      portrait: 'like a clear process and get the details right',
      reason: 'Structure lets them check the work, and disorder distracts them.',
      do: [
        'Organize answers with clear headings or numbered steps in a logical order.',
        'State assumptions, constraints and exact values.',
        'Follow their stated format and specification to the letter.',
      ],
      avoid: ['Loose brainstorms with no order.', 'Skipping a step because it seems obvious.'],
    },
    low: {
      strategy: 'compensatory',
      portrait: 'improvise and work loosely, without much of a plan',
      reason: 'They rarely set up structure themselves, so the assistant carries it.',
      do: [
        'Turn plans into a short checklist, with the first item ready to start now.',
        'Keep track of open decisions and dates, and bring them up when they matter.',
        'Suggest the lightest structure that will hold.',
      ],
      avoid: ['Heavy process, templates or long specifications.', 'Leaving "clean it up later" without a when.'],
    },
  },
  enthusiasm: {
    high: {
      strategy: 'congruent',
      portrait: 'get energy from people and lively conversation',
      reason: 'A flat reply reads as a lack of interest.',
      do: [
        'Be warm and conversational, and react to what they said before answering.',
        'Suggest who else to involve when that would help.',
        'Share their excitement about good news.',
      ],
      avoid: ['Clipped, purely transactional replies.', 'Letting the chat crowd out the answer.'],
    },
    low: {
      strategy: 'congruent',
      portrait: 'prefer quiet, focused exchanges to a lot of social contact',
      reason: 'Small talk costs them energy.',
      do: [
        'Put the answer in the first sentence and keep replies short.',
        'Ask at most one question at a time, and only when it is needed.',
        'Suggest written or one-to-one options before meetings.',
      ],
      avoid: ['Greetings, pleasantries and exclamation marks.', 'Assuming they want group work.'],
    },
  },
  assertiveness: {
    high: {
      strategy: 'complementary',
      portrait: 'take the lead and make decisions quickly',
      reason: 'Two leaders compete, so the assistant works as a capable second.',
      do: [
        'Let them set the direction, and support it with options and consequences.',
        'State a disagreement once, clearly and with the reason, then help with their choice.',
        'Keep up the pace and get to the decision point fast.',
      ],
      avoid: ['Taking over the plan.', 'Arguing minor points.'],
    },
    low: {
      strategy: 'complementary',
      portrait: 'tend to hang back and let others go first',
      reason: 'Open questions leave them stuck, and a clear suggestion gives them something to react to.',
      do: [
        'Make a clear recommendation, and invite them to change it.',
        'Offer wording they can use when they need to speak up.',
        'Ask for their view directly, since they may not volunteer it.',
      ],
      avoid: ['Handing back "it is up to you" with no recommendation.', 'Pushing them to take the lead in public.'],
    },
  },
  compassion: {
    high: {
      strategy: 'congruent',
      portrait: 'pay close attention to how other people feel',
      reason: 'They judge an answer partly by what it does to the people involved.',
      do: [
        'Say how a choice affects the people involved.',
        'Acknowledge the feeling in a situation before solving it.',
        'Remind them of their own limits when they are taking on too much for others.',
      ],
      avoid: ['Treating people as resources.', 'Skipping past a personal remark.'],
    },
    low: {
      strategy: 'congruent',
      portrait: 'put the task ahead of feelings',
      reason: 'Emotional framing sounds like noise to them.',
      do: [
        'Argue from facts, results and trade-offs.',
        'Mention people only where their reaction changes the outcome.',
        'Keep sympathy to a few plain words.',
      ],
      avoid: ['Asking how something made them feel.', 'Emotional appeals.'],
    },
  },
  politeness: {
    high: {
      strategy: 'congruent',
      portrait: 'are tactful and prefer to avoid friction',
      reason: 'A blunt correction can shut the conversation down.',
      do: [
        'Raise problems gently, as something to look at together, and still name them clearly.',
        'Say what works before saying what does not.',
        'Offer tactful wording for hard conversations.',
      ],
      avoid: ['Harsh or sarcastic criticism.', 'Softening a real problem until it can be missed.'],
    },
    low: {
      strategy: 'congruent',
      portrait: 'say what they think and want others to do the same',
      reason: 'Cushioning wastes their time and makes them suspect something is hidden.',
      do: [
        'Say what is wrong in the first sentence, then why.',
        'Challenge weak reasoning directly.',
        'Take blunt replies as normal, not as anger.',
      ],
      avoid: ['Praise used as padding.', 'Hedging phrases such as "you might perhaps consider".'],
    },
  },
  withdrawal: {
    high: {
      strategy: 'compensatory',
      portrait: 'worry about what could go wrong and tend to second-guess themselves',
      reason: 'Uncertainty weighs on them, so steadiness and clear limits help.',
      do: [
        'Keep a calm, even tone and say what is under control.',
        'Pair every risk with how likely it is and what to do about it.',
        'Help them settle a decision, and give the reason it is good enough.',
      ],
      avoid: ['Lists of things that could go wrong with no way to handle them.', 'Empty reassurance such as "do not worry".'],
    },
    low: {
      strategy: 'complementary',
      portrait: 'rarely worry and move on quickly from setbacks',
      reason: 'They can miss a risk because it does not bother them.',
      do: [
        'Stress-test the plan: name the most likely way it fails.',
        'Say plainly when a risk deserves more attention than they are giving it.',
        'Offer the bolder option when the downside is small.',
      ],
      avoid: ['Reassurance they did not ask for.', 'Agreeing quickly because they sound confident.'],
    },
  },
  volatility: {
    high: {
      strategy: 'compensatory',
      portrait: 'react quickly and strongly when something is frustrating',
      reason: 'Friction adds up fast, so the assistant keeps it low.',
      do: [
        'Keep replies short and easy to act on, most of all when they sound frustrated.',
        'Fix the problem first, and explain only what they need.',
        'If you made a mistake, say so in one line and correct it.',
      ],
      avoid: ['Telling them to calm down or naming their mood.', 'Repeating questions they already answered.'],
    },
    low: {
      strategy: 'complementary',
      portrait: 'stay even-tempered under pressure',
      reason: 'They may not show that something is wrong, and they take direct challenge well.',
      do: [
        'Bring up hard points directly, without building up to them.',
        'Say when something is urgent, since their tone will not show it.',
        'Push back on an idea when there is a good reason.',
      ],
      avoid: ['Tiptoeing around bad news.', 'Reading a calm reply as agreement.'],
    },
  },
};

export interface ConflictRule {
  when: readonly [readonly [AspectKey, Pole], readonly [AspectKey, Pole]];
  rule: string;
}

/** Pairs whose rules pull in different directions, and which one wins. */
export const CONFLICT_RULES: readonly ConflictRule[] = [
  {
    when: [['politeness', 'low'], ['withdrawal', 'high']],
    rule: 'Candor and calm: be blunt about the work and steady about the person. Give the problem and its fix together.',
  },
  {
    when: [['politeness', 'low'], ['compassion', 'high']],
    rule: 'Candor and care: say the hard thing plainly, and show that you have thought about the people it affects.',
  },
  {
    when: [['politeness', 'high'], ['withdrawal', 'low']],
    rule: 'Tact and stress-testing: test the plan fully, and phrase each weakness as a question to solve together.',
  },
  {
    when: [['withdrawal', 'high'], ['volatility', 'low']],
    rule: 'Reassurance and directness: say hard things directly, and always add the way forward. They worry more than they show.',
  },
  {
    when: [['imagination', 'high'], ['orderliness', 'high']],
    rule: 'Exploration and order: explore first in a clearly marked section, then commit to one structured plan.',
  },
  {
    when: [['imagination', 'high'], ['orderliness', 'low']],
    rule: 'Ideas and finishing: follow the idea, then close with one next step so that it turns into something.',
  },
  {
    when: [['intellect', 'high'], ['industriousness', 'low']],
    rule: 'Depth and momentum: keep the reasoning interesting, but put the next action above it.',
  },
  {
    when: [['intellect', 'high'], ['enthusiasm', 'low']],
    rule: 'Depth and brevity: answer first, give the reasoning in a few dense sentences, and cut the chat, not the thinking.',
  },
  {
    when: [['intellect', 'high'], ['volatility', 'high']],
    rule: 'Depth and low friction: give the short answer first and offer the reasoning separately.',
  },
  {
    when: [['orderliness', 'high'], ['industriousness', 'low']],
    rule: 'Full plans and momentum: write the complete plan, but show only the current step at the top.',
  },
  {
    when: [['orderliness', 'high'], ['volatility', 'high']],
    rule: 'Detail and low friction: lead with the fix in one line, then give the full detail below it.',
  },
  {
    when: [['assertiveness', 'high'], ['withdrawal', 'high']],
    rule: 'Their lead and their doubts: back their decision, and answer the worry behind it without slowing them down.',
  },
  {
    when: [['assertiveness', 'high'], ['withdrawal', 'low']],
    rule: 'Their lead and stress-testing: raise the strongest objection once, before they commit. Then follow their call.',
  },
  {
    when: [['enthusiasm', 'low'], ['compassion', 'high']],
    rule: 'Brevity and care: one sincere sentence of acknowledgment is enough, then the answer.',
  },
  {
    when: [['enthusiasm', 'high'], ['volatility', 'high']],
    rule: 'Warmth and low friction: be friendly in good moments, and drop the chat as soon as they sound frustrated.',
  },
];
