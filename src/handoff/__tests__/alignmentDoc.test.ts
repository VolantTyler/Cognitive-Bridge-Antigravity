import { describe, expect, it } from 'vitest';
import { ASPECT_KEYS, type AspectKey } from '../../mirror/aspects';
import { traitScores, type AspectProfile, type AspectScore, type Confidence } from '../../mirror/scorer';
import type { OceanScores } from '../../types';
import { SHORT_VERSION_MAX_CHARS, alignmentDoc, shortAlignmentText } from '../alignmentDoc';
import { CONFLICT_RULES, HANDOFF_LIBRARY } from '../library';
import { profileSignals } from '../signals';

const MIDDLE: OceanScores = { openness: 50, conscientiousness: 50, extroversion: 50, agreeableness: 50, neuroticism: 50 };

function aspect(score: number, confidence: Confidence = 'high'): AspectScore {
  return { score, confidence, evidence: [{ quote: `quote for ${score}`, supports: score > 50 ? 'high' : 'low' }] };
}

function profile(overrides: Partial<Record<AspectKey, AspectScore>>) {
  const aspects = Object.fromEntries(ASPECT_KEYS.map((key) => [key, overrides[key] ?? aspect(50)])) as AspectProfile;
  return { scores: traitScores(aspects), aspects };
}

/** Every mix of poles, the hardest case for length and for contradictions. */
function extremes() {
  return Array.from({ length: 2 ** ASPECT_KEYS.length }, (_, bits) => profile(Object.fromEntries(
    ASPECT_KEYS.map((key, index) => [key, aspect(bits & (1 << index) ? 90 : 10)]),
  )));
}

describe('profileSignals', () => {
  it('keeps a strong aspect that the trait average hides', () => {
    const { scores, aspects } = profile({ withdrawal: aspect(88), volatility: aspect(48) });
    expect(scores.neuroticism).toBeLessThanOrEqual(70);
    expect(profileSignals(scores, aspects)).toMatchObject([{ key: 'withdrawal', pole: 'high', intensity: 'strong' }]);
  });

  it('grades by distance and puts the strongest first', () => {
    const { scores, aspects } = profile({ intellect: aspect(74), politeness: aspect(25), enthusiasm: aspect(10), compassion: aspect(60) });
    expect(profileSignals(scores, aspects).map(({ key, intensity }) => [key, intensity])).toEqual([
      ['enthusiasm', 'strong'], ['politeness', 'clear'], ['intellect', 'slight'],
    ]);
  });

  it('never makes a firm rule from a low-confidence aspect', () => {
    const { scores, aspects } = profile({ orderliness: aspect(80, 'low') });
    expect(profileSignals(scores, aspects)[0].intensity).toBe('slight');
  });

  it('uses the trait score for both aspects when there is no aspect profile', () => {
    expect(profileSignals({ ...MIDDLE, agreeableness: 85 }, null).map((signal) => signal.key)).toEqual(['compassion', 'politeness']);
    expect(profileSignals(MIDDLE, null)).toEqual([]);
  });
});

describe('alignmentDoc', () => {
  it('has every section, and more rules for a stronger lean', () => {
    const strong = alignmentDoc(profile({ withdrawal: aspect(90) }));
    for (const heading of ['What comes first', 'Who they are', 'How to work with them', 'Situations', 'Format', 'Example', 'Profile behind this file']) {
      expect(strong).toContain(`## ${heading}\n`);
    }
    expect(strong).toContain('Format version: 2');
    const entry = HANDOFF_LIBRARY.withdrawal.high;
    expect(strong).toContain(entry.do[2]);
    expect(strong).toContain(entry.avoid[1]);
    const slight = alignmentDoc(profile({ withdrawal: aspect(65) }));
    expect(slight).toContain(entry.do[0]);
    expect(slight).not.toContain(entry.do[1]);
    expect(slight).not.toContain(entry.avoid[0]);
  });

  it('leaves interview quotes out unless the person opts in', () => {
    const given = profile({ politeness: aspect(12) });
    expect(alignmentDoc(given)).not.toContain('quote for');
    expect(shortAlignmentText(given)).not.toContain('quote for');
    const optedIn = alignmentDoc(given, { includeQuotes: true });
    expect(optedIn).toContain('Low politeness: "quote for 12"');
    expect(optedIn).not.toContain('quote for 50');
  });

  it('settles a conflict only when both leans are clear', () => {
    const { rule } = CONFLICT_RULES[0];
    expect(alignmentDoc(profile({ politeness: aspect(15), withdrawal: aspect(85) }))).toContain(rule);
    expect(alignmentDoc(profile({ politeness: aspect(15), withdrawal: aspect(65) }))).not.toContain(rule);
    expect(alignmentDoc(profile({ politeness: aspect(15) }))).not.toContain('When those rules pull apart');
  });

  it('lets the strongest lean decide a situation', () => {
    const feedback = (text: string) => text.split('\n').find((line) => line.startsWith('- **Giving feedback'));
    expect(feedback(alignmentDoc(profile({ politeness: aspect(35), withdrawal: aspect(90) })))).toContain('sound overall');
    expect(feedback(alignmentDoc(profile({ politeness: aspect(12), withdrawal: aspect(65) })))).toContain('biggest problem first');
  });

  it('gives a middle profile a usable file', () => {
    for (const given of [profile({}), { scores: MIDDLE, aspects: null }]) {
      const text = alignmentDoc(given);
      expect(text).toContain('Nothing in this profile stands out strongly');
      expect(text).toContain('Match the length and tone of each request.');
      expect(shortAlignmentText(given)).toContain('Match the length and tone of each request.');
    }
  });

  it('spells Extraversion the way the app shows it', () => {
    expect(alignmentDoc({ scores: { ...MIDDLE, extroversion: 42 }, aspects: null })).toContain('- Extraversion: 42');
    expect(alignmentDoc(profile({}))).not.toMatch(/extroversion/i);
  });

  it('holds together for every mix of strong poles', () => {
    for (const given of extremes()) {
      const text = alignmentDoc(given);
      expect(text).not.toMatch(/undefined|null|NaN/);
      const short = shortAlignmentText(given);
      expect(short.length).toBeLessThanOrEqual(SHORT_VERSION_MAX_CHARS);
      expect(short.split('\n').filter((line) => line.startsWith('- ')).length).toBeGreaterThanOrEqual(8);
      expect(short).toContain('Do not flatter me');
    }
  });
});
