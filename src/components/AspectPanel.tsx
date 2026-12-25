/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { TRAIT_LABELS, OCEAN_TRAITS } from '../jev/questions';
import { ASPECTS, TRAIT_ASPECTS } from '../mirror/aspects';
import { aspectBand, leastCertain, type AspectProfile, type Confidence } from '../mirror/scorer';

const CONFIDENCE_LABEL: Record<Confidence, string> = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
};

/** Read-only: the ten aspects behind the five scores, with the answers they came from. */
export default function AspectPanel({ aspects }: { aspects: AspectProfile }) {
  const uncertain = leastCertain(aspects).map((key) => ASPECTS[key].label);
  return (
    <section aria-label="Aspects behind your scores" className="p-4 bg-bg-surface border border-border-primary rounded-lg">
      <h4 className="text-sm font-semibold text-text-primary">What your scores are based on</h4>
      {uncertain.length > 0 && (
        <p className="mt-1 text-xs text-text-secondary">Least certain: {uncertain.join(', ')}.</p>
      )}
      <dl className="mt-3 space-y-3">
        {OCEAN_TRAITS.map((trait) => (
          <div key={trait}>
            <dt className="text-xs font-bold text-text-primary">{TRAIT_LABELS[trait]}</dt>
            {TRAIT_ASPECTS[trait].map((key) => {
              const aspect = aspects[key];
              return (
                <dd key={key} className="mt-1 text-xs text-text-secondary">
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <span>{ASPECTS[key].label}: <strong className="text-text-primary">{aspectBand(aspect.score)}</strong></span>
                    <span>{CONFIDENCE_LABEL[aspect.confidence]}</span>
                  </div>
                  <p className="mt-0.5 italic text-text-muted">
                    {aspect.evidence.length > 0 ? `You said: “${aspect.evidence[0].quote}”` : 'Your answers did not show this clearly.'}
                  </p>
                </dd>
              );
            })}
          </div>
        ))}
      </dl>
    </section>
  );
}
