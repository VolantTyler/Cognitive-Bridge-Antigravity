# AGENTS.md

## Cursor Cloud specific instructions

Cognitive Bridge is a single-page **Vite + React 19 + TypeScript** web app (an AI Studio applet) that maps a user's OCEAN personality traits to AI steering directives. It uses the **Gemini API** (`@google/genai`) for chat and **Firebase** (Firestore/Auth/Analytics) for persistence. Standard commands live in `package.json` `scripts`.

### Services
There is one primary service: the Vite dev web app. A secondary Python script (`scripts/agent_eval.py` + `requirements.txt`) exists only for the CI "Psychometric Agent Evaluation" workflow and is not part of the local dev loop.

### Running / building / linting / testing
- Dev server: `npm run dev` (serves on port 3000, host `0.0.0.0`).
- Lint: `npm run lint` (this is `tsc --noEmit`, a typecheck — there is no ESLint).
- Build: `npm run build`.
- Tests: `npm run test` (Vitest).

### Non-obvious caveats
- **The Vitest suite includes a LIVE Firestore integration test** (`src/components/__tests__/FeedbackRules.integration.test.ts`). It connects to the real Firebase project using the public config hardcoded in `src/services/firebase.ts`, so it **requires network access** and is not hermetic.
- That integration test may only hold cases the production rules refuse, so it saves nothing. A test that saves a document belongs in `src/test/firestore.rules.test.ts`, which runs on the Firestore emulator (`npm run test:rules`).
- **Vertex AI & Firebase Functions** handle the AI chat features (the Mirror diagnostic chat and the Playground/Bridge comparison) in the web application. When running locally via Firebase emulators, the Cloud Function proxy expects Application Default Credentials (ADC) configured in the local shell.
- **`GEMINI_API_KEY`** is only required if running the offline psychometric agent evaluation script (`scripts/agent_eval.py`). Set it in a `.env.local` file at the repo root (`GEMINI_API_KEY="..."`). Without it, running the python script will raise a configuration error.
- You can exercise the core flow end-to-end in the UI **without** running the Firebase Functions or having Google Cloud access: on "The Mirror", use a "pre-calibrated test profile" preset button to set OCEAN scores, then proceed to "The Tailor" (directive mapping) and "The Bridge". Only the live chat sessions require the backend function running.
