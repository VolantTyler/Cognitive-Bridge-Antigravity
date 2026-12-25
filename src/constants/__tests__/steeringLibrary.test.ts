import { describe, it, expect } from 'vitest';
import { APP_VERSION_LABEL } from '../../appVersion';
import {
  STEERING_LIBRARY,
  getActiveDirectives,
  generateAlignmentPrompt,
  generateInverseAlignmentPrompt,
  generatePortableMetadata,
  MIRROR_SYSTEM_PROMPT,
  ALIGNMENT_STRATEGY_INFO,
  COGNITIVE_BRIDGE_APP_URL,
} from '../../constants';
import { OceanScores } from '../../types';

function directiveTextFor(scores: OceanScores, trait: keyof OceanScores): string | undefined {
  return getActiveDirectives(scores).find((d) => d.trait === trait)?.text;
}

describe('STEERING_LIBRARY (doc 02 matrix)', () => {
  it('has strategy tags on every directive', () => {
    expect(STEERING_LIBRARY).toHaveLength(10);
    for (const d of STEERING_LIBRARY) {
      expect(['congruent', 'complementary', 'compensatory']).toContain(d.strategy);
    }
  });

  it('high Agreeableness produces supportive congruent directive, not adversarial', () => {
    const scores: OceanScores = {
      openness: 50,
      conscientiousness: 50,
      extroversion: 50,
      agreeableness: 85,
      neuroticism: 50,
    };
    const text = directiveTextFor(scores, 'agreeableness') ?? '';
    expect(text.toLowerCase()).toMatch(/supportive|empathetic|diplomatic|rapport/);
    expect(text.toLowerCase()).not.toMatch(/adversarial|critical|challenge/);
  });

  it('low Extraversion produces concise low-friction directive, not bubbly', () => {
    const scores: OceanScores = {
      openness: 50,
      conscientiousness: 50,
      extroversion: 15,
      agreeableness: 50,
      neuroticism: 50,
    };
    const text = directiveTextFor(scores, 'extroversion') ?? '';
    expect(text.toLowerCase()).toMatch(/concise|low-friction|directly with the answer/);
    expect(text.toLowerCase()).not.toMatch(/high-energy|enthusiastic|bubbly|friendly language to engage/);
  });

  it('high Conscientiousness produces density/precision, not flexibility', () => {
    const scores: OceanScores = {
      openness: 50,
      conscientiousness: 85,
      extroversion: 50,
      agreeableness: 50,
      neuroticism: 50,
    };
    const text = directiveTextFor(scores, 'conscientiousness') ?? '';
    expect(text.toLowerCase()).toMatch(/high-density|precision|rigorously structured/);
    expect(text.toLowerCase()).not.toMatch(/flexible|spontaneous|organic flow/);
  });

  it('generateAlignmentPrompt prefixes directives with strategy tags', () => {
    const scores: OceanScores = {
      openness: 50,
      conscientiousness: 85,
      extroversion: 50,
      agreeableness: 85,
      neuroticism: 50,
    };
    const prompt = generateAlignmentPrompt(scores);
    expect(prompt).toContain('ALIGNMENT THEORY (Cognitive Bridge)');
    expect(prompt).toContain('- [congruent]');
    expect(prompt).toContain('<mark-bridge');
    expect(prompt).toContain('alignment mechanics');
    expect(prompt).toContain('NEVER describe reinforcing bias');
  });

  it('generateAlignmentPrompt uses neutral highlight rubric when no directives apply', () => {
    const scores: OceanScores = {
      openness: 50,
      conscientiousness: 50,
      extroversion: 50,
      agreeableness: 50,
      neuroticism: 50,
    };
    const prompt = generateAlignmentPrompt(scores);
    expect(getActiveDirectives(scores)).toHaveLength(0);
    expect(prompt).toContain('no critical trait spikes');
    expect(prompt).toContain('Do NOT invent a congruent, compensatory, or complementary strategy');
    expect(prompt).not.toContain('active directive strategy (congruent, compensatory, or complementary)');
  });

  it('asks unaligned highlights to explain the mis-alignment directive, not to reinforce the trait', () => {
    const prompt = generateInverseAlignmentPrompt({ openness: 50, conscientiousness: 50, extroversion: 50, agreeableness: 90, neuroticism: 50 });
    expect(prompt).toContain('Challenge assumptions with unvarnished critique');
    expect(prompt).toContain('demonstrate the mis-alignment directives above');
    expect(prompt).toContain('Name the relevant OCEAN trait spike(s) and the mis-alignment directive');
    expect(prompt).not.toMatch(/reinforc|feeds that bias/i);
  });

  it('generateInverseAlignmentPrompt uses neutral highlight rubric when no misalignment directives apply', () => {
    const scores: OceanScores = {
      openness: 50,
      conscientiousness: 50,
      extroversion: 50,
      agreeableness: 50,
      neuroticism: 50,
    };
    const prompt = generateInverseAlignmentPrompt(scores);
    expect(prompt).toContain('mid-range OCEAN profile with no trait spikes');
    expect(prompt).not.toContain('Name the relevant OCEAN trait spike(s) and the mis-alignment directive');
  });

  it('generateInverseAlignmentPrompt forbids aligned explanation language', () => {
    const scores: OceanScores = {
      openness: 50,
      conscientiousness: 15,
      extroversion: 50,
      agreeableness: 90,
      neuroticism: 50,
    };
    const prompt = generateInverseAlignmentPrompt(scores);
    expect(prompt).toContain('MIS-ALIGNMENT DIRECTIVES');
    expect(prompt).toContain('NEVER use language like "balances"');
    expect(prompt).toContain('what an aligned response would do differently');
  });

  it('generateInverseAlignmentPrompt does not tell the bot to agree while its directives challenge', () => {
    const scores: OceanScores = {
      openness: 50,
      conscientiousness: 50,
      extroversion: 50,
      agreeableness: 90,
      neuroticism: 50,
    };
    const prompt = generateInverseAlignmentPrompt(scores);
    expect(prompt).toContain('Challenge assumptions with unvarnished critique');
    expect(prompt).not.toContain('Do not challenge them');
    expect(prompt).not.toContain("Reinforce the user's perspective completely");
    expect(prompt).toContain('Follow the mis-alignment directives fully');
  });
});

describe('portable exports', () => {
  const scores: OceanScores = {
    openness: 85,
    conscientiousness: 15,
    extroversion: 50,
    agreeableness: 90,
    neuroticism: 20,
  };

  it('includes strategy definitions and the app link, without a research section', () => {
    const markdown = generatePortableMetadata(scores);

    expect(markdown).toContain(`ALIGNMENT.md (${APP_VERSION_LABEL})`);
    expect(markdown).toContain(`Cognitive Bridge ${APP_VERSION_LABEL}`);
    expect(markdown).toContain('## Strategy definitions');
    expect(markdown).toContain(ALIGNMENT_STRATEGY_INFO.congruent.tooltip);
    expect(markdown).toContain(ALIGNMENT_STRATEGY_INFO.compensatory.tooltip);
    expect(markdown).toContain(ALIGNMENT_STRATEGY_INFO.complementary.tooltip);
    expect(markdown).toContain(COGNITIVE_BRIDGE_APP_URL);
    expect(markdown).not.toContain('## Research references');
    expect(markdown).not.toContain('bibliographic citations');
  });

  it('spells Extraversion in the exported profile heading', () => {
    const markdown = generatePortableMetadata({ ...scores, extroversion: 42 });

    expect(markdown).toContain('* **Extraversion:** 42/100');
    expect(markdown).not.toContain('Extroversion');
  });
});

describe('MIRROR_SYSTEM_PROMPT score example', () => {
  it('keeps the five OCEAN keys and uses neutral placeholders instead of sample numbers', () => {
    expect(MIRROR_SYSTEM_PROMPT).toContain('"openness": <0-100>');
    expect(MIRROR_SYSTEM_PROMPT).toContain('"conscientiousness": <0-100>');
    expect(MIRROR_SYSTEM_PROMPT).toContain('"extroversion": <0-100>');
    expect(MIRROR_SYSTEM_PROMPT).toContain('"agreeableness": <0-100>');
    expect(MIRROR_SYSTEM_PROMPT).toContain('"neuroticism": <0-100>');
    expect(MIRROR_SYSTEM_PROMPT).not.toMatch(/"(openness|conscientiousness|extroversion|agreeableness|neuroticism)":\s*\d+/);
  });
});

describe('MIRROR_SYSTEM_PROMPT bleed rules', () => {
  it('scores agreeableness and conscientiousness in both directions and asks a balanced probe', () => {
    expect(MIRROR_SYSTEM_PROMPT).toContain('TRAIT BLEED / ASPECT DISAMBIGUATION');
    expect(MIRROR_SYSTEM_PROMPT).toContain('Working overnight / taking on extra work');
    expect(MIRROR_SYSTEM_PROMPT).toContain('Each can inflate or deflate the other');
    expect(MIRROR_SYSTEM_PROMPT).toContain('Conscientiousness affecting Agreeableness');
    expect(MIRROR_SYSTEM_PROMPT).toContain(
      "Bluntness and putting the task ahead of people's feelings are low-Agreeableness cues",
    );
    expect(MIRROR_SYSTEM_PROMPT).toContain(
      "The deadline moved to tomorrow. You can spend the rest of today finishing the piece you started, because you like closing a loop, or you can spend it with a teammate who's had a stressful week, because you want them to feel supported. Which fits you, and why?",
    );
    expect(MIRROR_SYSTEM_PROMPT).not.toContain('staying in sync with people');
    expect(MIRROR_SYSTEM_PROMPT).not.toContain('keep grinding anyway');
    expect(MIRROR_SYSTEM_PROMPT).not.toContain('falls sick');
    expect(MIRROR_SYSTEM_PROMPT).toContain('bleed_risk: agreeableness_vs_conscientiousness');
    expect(MIRROR_SYSTEM_PROMPT).toContain('exactly 5 scenarios/questions');
  });
});
