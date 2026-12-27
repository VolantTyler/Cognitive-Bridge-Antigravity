/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { motion } from 'motion/react';
import { OceanScores } from '../types';
import { alignmentDoc, shortAlignmentText, signalTitle } from '../handoff/alignmentDoc';
import { profileSignals, type Signal } from '../handoff/signals';
import { Brain, ArrowRight, Dna, Activity, Users, ShieldAlert, Heart, Copy, Check, FileCode } from 'lucide-react';
import OceanCards from './OceanCards';
import { RESULTS_HEADING, RESULTS_SUB } from '../constants/paywallCopy';
import StrategyBadge from './StrategyBadge';
import AspectPanel from './AspectPanel';
import type { AspectProfile } from '../mirror/scorer';

interface TailorProps {
  scores: OceanScores;
  /** Null for presets and for interviews scored before aspects existed. */
  aspects?: AspectProfile | null;
  onNext: () => void;
}

const TRAIT_CONFIG = {
  openness: { label: 'Openness', color: 'text-accent-purple' },
  conscientiousness: { label: 'Conscientiousness', color: 'text-accent-blue' },
  extroversion: { label: 'Extraversion', color: 'text-accent-yellow' },
  agreeableness: { label: 'Agreeableness', color: 'text-accent-green' },
  neuroticism: { label: 'Neuroticism', color: 'text-accent-red' },
};

type Destination = 'project' | 'custom' | 'agent';

const DESTINATIONS: Record<Destination, { label: string; hint: string; short: boolean }> = {
  project: {
    label: 'A Claude project, custom GPT or Gemini Gem',
    hint: 'Copies the full file. Paste it into the instructions box.',
    short: false,
  },
  custom: {
    label: 'Personal or custom instructions',
    hint: 'Copies a short version, under 1,500 characters. Paste it into the custom instructions in your settings.',
    short: true,
  },
  agent: {
    label: 'A coding agent',
    hint: 'Copies the full file. Save it as ALIGNMENT.md in your project and mention it in your agent instructions file.',
    short: false,
  },
};

interface DirectiveCard {
  id: string;
  title: string;
  signal: Signal;
}

/** One card per aspect. A preset has only trait scores, so its cards are per trait. */
function directiveCards(signals: Signal[], hasAspects: boolean): DirectiveCard[] {
  if (hasAspects) return signals.map((signal) => ({ id: signal.key, title: signalTitle(signal), signal }));
  const cards: DirectiveCard[] = [];
  for (const signal of signals) {
    if (cards.some((card) => card.id === signal.trait)) continue;
    cards.push({
      id: signal.trait,
      title: `${signal.pole === 'high' ? 'High' : 'Low'} ${TRAIT_CONFIG[signal.trait].label}`,
      signal,
    });
  }
  return cards;
}

const INTENSITY_LABEL: Record<Signal['intensity'], string> = {
  strong: 'Strong',
  clear: 'Clear',
  slight: 'Slight',
};

export default function Tailor({ scores, aspects = null, onNext }: TailorProps) {
  const [copied, setCopied] = useState(false);
  
  const [destination, setDestination] = useState<Destination>('project');
  const [includeQuotes, setIncludeQuotes] = useState(false);
  const signals = profileSignals(scores, aspects);
  const cards = directiveCards(signals, aspects !== null);
  const target = DESTINATIONS[destination];
  // Both above 70 for now. A better trigger later is the model's bleed_risk flag.
  const showBleedChip = scores.agreeableness > 70 && scores.conscientiousness > 70;

  const handleCopy = () => {
    const profile = { scores, aspects };
    navigator.clipboard.writeText(target.short ? shortAlignmentText(profile) : alignmentDoc(profile, { includeQuotes }));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="h-full flex flex-col gap-6 overflow-hidden">
      <div>
        <h2 className="text-lg font-semibold text-text-primary">{RESULTS_HEADING}</h2>
        <p className="mt-1 text-sm text-text-secondary">{RESULTS_SUB}</p>
      </div>
      <OceanCards scores={scores} />

      <div className="flex-1 flex flex-col bg-bg-secondary text-text-primary font-sans border border-border-primary rounded-xl overflow-hidden shadow-2xl relative transition-colors duration-300 min-h-0">
        <div className="p-4 bg-bg-surface/95 backdrop-blur-sm border-b border-border-primary flex items-center justify-between transition-colors duration-300">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-button-brand flex items-center justify-center shadow-lg shadow-orange-500/20">
              <Brain className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="font-medium tracking-tight text-text-primary">The Tailor</h2>
              <p className="text-xs text-text-muted uppercase tracking-widest">Personality Analysis</p>
            </div>
          </div>
        </div>

        <div className="flex-1 flex flex-col gap-6 p-6 min-h-0 overflow-hidden">
          {showBleedChip && (
            <div className="px-4 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-[11px] text-status-warning font-medium shrink-0">
              Your Agreeableness and Conscientiousness scores may overlap, so read them together.
            </div>
          )}

          <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-6 min-h-0">
        <div className="flex flex-col gap-4 overflow-hidden">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Brain className="w-5 h-5 text-status-brand" />
              <h3 className="text-lg font-medium">Alignment Directives</h3>
            </div>
            <button
              onClick={handleCopy}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-all text-[10px] font-bold tracking-widest ${
                copied
                  ? 'bg-green-500/20 border-green-500/50 text-status-success'
                  : 'bg-bg-surface border border-border-secondary text-text-muted hover:text-text-primary hover:border-text-muted'
              }`}
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied to Clipboard' : 'Export Personality Profile'}
            </button>
          </div>
          
          <div className="flex-1 overflow-y-auto pr-2 space-y-3 custom-scrollbar">
            {/* Meta context explanation */}
            <div className="p-4 bg-orange-500/5 border border-orange-500/20 rounded-lg">
               <div className="flex items-center gap-2 mb-2">
                  <FileCode className="w-4 h-4 text-status-brand" />
                  <span className="text-xs font-bold text-status-brand">ALIGNMENT.md Generator</span>
               </div>
               <label className="block text-xs text-text-secondary">
                 Where will you use it?
                 <select
                   value={destination}
                   onChange={(event) => setDestination(event.target.value as Destination)}
                   className="mt-1 block w-full rounded border border-border-secondary bg-bg-surface px-2 py-1.5 text-sm text-text-primary"
                 >
                   {(Object.keys(DESTINATIONS) as Destination[]).map((key) => (
                     <option key={key} value={key}>{DESTINATIONS[key].label}</option>
                   ))}
                 </select>
               </label>
               <p className="mt-2 text-xs text-text-secondary leading-relaxed">{target.hint}</p>
               {aspects && !target.short && (
                 <label className="mt-2 flex items-start gap-2 text-xs text-text-secondary">
                   <input
                     type="checkbox"
                     checked={includeQuotes}
                     onChange={(event) => setIncludeQuotes(event.target.checked)}
                     className="mt-0.5"
                   />
                   Include short quotes from my interview
                 </label>
               )}
            </div>

            {aspects && <AspectPanel aspects={aspects} />}

            {cards.length > 0 && (
              <p className="text-xs text-text-secondary">
                What the file tells an AI about working with you. &ldquo;They&rdquo; means you.
              </p>
            )}
            {cards.length > 0 ? (
              cards.map(({ id, title, signal }, i) => (
                <motion.div
                  key={id}
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: i * 0.1 }}
                  className="p-4 bg-bg-surface border border-border-primary rounded-lg group hover:border-orange-500/50 transition-colors duration-300"
                >
                  <div className="flex items-center gap-2 mb-2 flex-wrap">
                    <span className={`text-[10px] px-2 py-0.5 rounded uppercase font-bold ${
                      signal.pole === 'high' ? 'bg-orange-500/20 text-status-brand' : 'bg-blue-500/20 text-accent-blue'
                    }`}>
                      {title}
                    </span>
                    <span className="text-xs text-text-muted">{INTENSITY_LABEL[signal.intensity]}</span>
                    {/* A trait card covers two aspects, which can differ in strategy. The score tile shows the trait's. */}
                    {aspects && <StrategyBadge strategy={signal.entry.strategy} tooltipPlacement="above" />}
                  </div>
                  <p className="text-sm text-text-secondary leading-relaxed">{signal.entry.do[0]}</p>
                  <p className="mt-1 text-xs text-text-muted leading-relaxed">{signal.entry.reason}</p>
                </motion.div>
              ))
            ) : (
              <div className="p-8 border border-dashed border-border-secondary rounded-xl flex flex-col items-center justify-center text-center gap-3 opacity-50">
                <ShieldAlert className="w-8 h-8" />
                <p className="text-sm">Nothing in your profile stands out strongly. <br/>Your file asks for a balanced, helpful style.</p>
              </div>
            )}
          </div>
        </div>

        <div className="bg-bg-surface border border-border-primary rounded-xl p-6 flex flex-col gap-6 transition-colors duration-300">
          <div className="flex flex-col gap-2">
            <h3 className="text-xl font-bold tracking-tight">The "Tailor" Synthesis</h3>
            <p className="text-sm text-text-secondary">Your profile has been mapped to specific steering directives in the agent's logic. This ensures the model compensates for your biases and enhances your strengths.</p>
          </div>

          <div className="space-y-4">
            <div className="flex items-start gap-4">
              <div className="w-8 h-8 rounded-full bg-orange-500/20 flex items-center justify-center shrink-0">
                <Activity className="w-4 h-4 text-status-brand" />
              </div>
              <div>
                <h4 className="text-sm font-semibold">Recursive Memory</h4>
                <p className="text-xs text-text-secondary mt-1">Directives injected via system prompt to guide procedural skills.</p>
              </div>
            </div>
            <div className="flex items-start gap-4">
              <div className="w-8 h-8 rounded-full bg-blue-500/20 flex items-center justify-center shrink-0">
                <Heart className="w-4 h-4 text-accent-blue" />
              </div>
              <div>
                <h4 className="text-sm font-semibold">Bias Mitigation</h4>
                <p className="text-xs text-text-secondary mt-1">Programmatically reduces agreeableness bias based on your score.</p>
              </div>
            </div>
          </div>

          <div className="mt-auto pt-6 border-t border-border-primary">
            <button 
              onClick={onNext}
              className="w-full py-4 bg-button-brand hover:bg-button-brand-hover text-white font-bold rounded-xl transition-all shadow-xl shadow-orange-500/20 flex items-center justify-center gap-2 group"
            >
              Initialize Aligned Agent
              <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
