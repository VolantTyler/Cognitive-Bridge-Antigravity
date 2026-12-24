# Scoring and chatbot baseline

Records how the product behaves today on three measures, so later changes to
scoring, the handoff prompt and the Bridge bots can be shown to help. It uses
the product's own prompts from `src/constants.ts` and changes nothing in the app.

```bash
# No key and no network. Prints the call count and an upper-bound cost.
npm run baseline:dry-run

# Live run. The key is read only from the environment.
export OPENROUTER_API_KEY="your-openrouter-key"
npm run baseline
```

The shipped config makes 828 calls. Results go to
`scripts/baseline/results/baseline.json`, which is meant to be committed. Each
call's tokens and cost go to `scripts/baseline/output/ledger.jsonl` (gitignored).
The run stops before any call that would pass `hardStopUsd`.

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
