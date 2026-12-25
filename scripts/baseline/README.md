# Scoring and chatbot baseline

Records how the product behaves today on three measures, so later changes to
scoring, the handoff prompt and the Bridge bots can be shown to help. It uses
the product's own prompts from `src/mirror/` and `src/constants.ts` and changes nothing in the app.

```bash
# No key and no network. Prints the call count and an upper-bound cost.
npm run baseline:dry-run

# Live run. The key is read only from the environment.
export OPENROUTER_API_KEY="your-openrouter-key"
npm run baseline
```

The shipped config makes 828 calls. Results go to the config's `paths.results`,
which is meant to be committed. Each
call's tokens and cost go to `scripts/baseline/output/ledger.jsonl` (gitignored).
The run stops before any call that would pass `hardStopUsd`.

To test the scorer alone, score the transcripts of an earlier run again. This
holds no interviews and skips the bots:

```bash
npm run baseline -- --rescore scripts/baseline/results/baseline.json
# New interviews and scores only, without the bot replies and the judge:
npm run baseline -- --skip-blind
```

`questionsPerInterview` is 5 (quick) or 10 (full).

## What it measures

| Measure | How | Target |
| --- | --- | --- |
| Band agreement | Each of 12 personas sits 5 full Mirror interviews. Per trait, the share of interviews in the most common band (below 30, 30 to 70, above 70) | 85% or more |
| Score spread | One finished transcript per persona is scored 10 times. Sample standard deviation per trait | 8 points or less |
| Blind identification | Both Bridge bots answer 3 messages per persona. A judge sees the two replies without labels or highlight explanations and picks the aligned one | 90% or more |

Band agreement also reports how often the band matched the one the persona was
written for. That is a rough accuracy check, not a validated one: a persona is
a model playing a description.

## Personas

`personas.ts` holds 12: one at each pole of each trait and average elsewhere,
plus two mixed profiles. Each has a `target` profile. The bots in the blind
check are built from that target, not from the Mirror's scores, so a scoring
error does not leak into the bot measure.

## What this does not show

- Interviews run through OpenRouter, not the app's Vertex proxy. The app sets a
  thinking budget per Mirror turn. This run sends one reasoning effort for all
  calls. The Mirror and bot temperature is set to 1 because the app leaves it
  at the model default.
- The transcript starts with a user turn, "Please begin the interview.", before
  the Mirror's welcome. The app starts with the welcome.
- The blind check covers the first turn only. It does not show drift in a long chat.
- The judge is a model from a different family than the bots. The config
  loader refuses one from the same family.
- Prices in `config.json` are snapshots. Check them before a live run.

## Recorded scorer comparison: 2026-12-25

Both runs rescore the interviews in `results/scoring-v2.json` with anchors at 25
and 75. `results/anchors-flash-lite.json` cost $0.07 and
`results/anchors-3.8-flash.json` cost $0.39, at the 2026 price. Each is one run,
so small differences may be noise.

| Measure | Flash-Lite, old anchors | Flash-Lite, new anchors | 3.8 Flash, new anchors |
| --- | --- | --- | --- |
| Matched the persona's design | 72% | 49% | 77% |
| Average targets (50) in the right band | 179 of 220 | 88 of 220 | 185 of 220 |
| Strong targets (15 or 85) in the right band | 36 of 80 | 58 of 80 | 46 of 80 |

- The app now scores with Gemini 3.8 Flash.
- 3.8 Flash misses strong targets mostly through one of a trait's two aspects.
  Mean scores, before the pull toward 50: for low conscientiousness,
  orderliness 34 and industriousness 51. For low extraversion, enthusiasm 28
  and assertiveness 50. For high neuroticism, withdrawal 84 and volatility 48.
- A follow-up run (`results/questions-3.8-flash.json`, $0.64 with its new interviews) tried
  an opening scenario that also asked what happens to the bug afterwards, and an
  interviewer told to give each aspect its own moment. Average targets went from
  185 to 178 and strong targets from 46 to 51, with no clear gain on the two
  aspects it was meant to fix. Those changes were removed. One interview's first
  scoring pass had failed, so its `ok` flag was set by hand before the rescore.
- Across both runs, one aspect is often clear while the trait average is not. Both
  high-neuroticism personas scored 70 or more on withdrawal in all 20 interviews,
  but the trait average passed 70 in 9 of 20. Directives that switch on
  aspects would use that signal.
- The high-neuroticism personas are written as worriers, not as irritable people, so
  an average volatility score fits them. Their target of 85 for the whole trait
  asks for more than their description shows. The targets were left as they are.

## Recorded runs of the separate scorer: 2026-12-24

Same models as the first recorded run below. The first column is that run.
`results/scoring-v2-rescore.json` scores its transcripts again with the separate
scorer. `results/scoring-v2.json` is a full run with the new questions too.

| Measure | One-call Mirror | Rescored | Full run |
| --- | --- | --- | --- |
| Matched the persona's design | 55% | 69% | 72% |
| Average targets (50) in the right band | 117 of 220 | 165 of 220 | 179 of 220 |
| Strong targets (15 or 85) in the right band | 48 of 80 | 41 of 80 | 36 of 80 |
| Mean share in the most common band | 81% | 84% | 88% |
| Blind identification | 36 of 36 | not run | 35 of 36 |

- The gain is all in average targets. Strong ones got worse, and the overall
  figure hides that because 220 of the 300 checks have an average target.
- The scorer returned exactly 30 or 70 for 54% (rescored) and 64% (full run) of the aspects.
  Those were rubric anchors, and they sit on the band cut-offs. The
  anchors have since moved to 25 and 75. That change is not measured yet.
- Moving the recorded scores by the same amount recovers strong targets and loses
  more average ones, so the anchors alone may not be enough on this model.
- Score spread is 0 because the scorer runs at temperature 0. It shows
  repeatability, not accuracy.

## Recorded run: 2026-12-24

This run used the earlier one-call Mirror, where the interviewer also scored.

`results/baseline.json`, on `google/gemini-2.5-flash-lite` for the Mirror, both
bots and the personas. OpenRouter no longer serves `google/gemini-2.5-flash`,
the live app's model, so these numbers are a yardstick for prompt changes, not
the app's own performance. Compare against them only with the same models. The
run used the prompts at commit `1fda2c7`, before the unaligned bot's highlight
wording was corrected.

| Measure | Result | Target |
| --- | --- | --- |
| Score spread | Mean SD 5.8, worst 15.2. 47 of 60 cells within target | 8 or less |
| Band agreement | Mean 81%. 22 of 60 cells at target | 85% |
| Matched the persona's design | 55% (conscientiousness 23%, neuroticism 35%) | none set |
| Blind identification | 36 of 36 | 90% |

- Low-conscientiousness personas (target 15) averaged 67.5. In the five
  `conscientiousness-low` interviews the persona chose the quick hack in question
  1 every time and still scored 45 to 75, which points at the scoring.
- In 10 of 60 interviews the Mirror's visible replies contained its internal
  scoring notes.
- The blind check is at its ceiling, so it cannot show the bots improving.
