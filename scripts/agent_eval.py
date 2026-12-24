#!/usr/bin/env python3
"""
Cognitive Bridge - Psychometric Agent Testing Framework
Uses the Google Antigravity SDK to simulate and validate personality diagnostic interviews,
OCEAN profiling accuracy, and playground alignment behavior.
"""

import asyncio
from contextlib import asynccontextmanager
import json
import math
import re
import os
import sys

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

# Fail fast in CI: Antigravity's RetryConfig.benchmark() retries 429/503 for hours.
_AGENT_SHUTDOWN_TIMEOUT_SECONDS = 60
_AGENT_CHAT_TIMEOUT_SECONDS = 120
# Primary is Antigravity's gemini-3.8-flash. Backups are ids that still serve.
# Do not put gemini-2.5-pro or gemini-1.5-flash here: on this key they 404
# ("no longer available to new users" / "not found for generateContent").
# The API names gemini-3.1-pro-preview as the replacement for gemini-2.5-pro.
# gemini-2.5-flash is kept because it completed a live turn during a 503 spike.
DEFAULT_EVAL_MODELS = (
    "gemini-3.8-flash",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.1-pro-preview",
)
RETIRED_EVAL_MODELS = (
    "gemini-2.5-pro",
    "gemini-1.5-flash",
    "gemini-1.5-pro",
)

QUOTA_ERROR_HINT = (
    "Gemini API quota exceeded (likely free-tier limits on GEMINI_API_KEY). "
    "Enable billing at https://aistudio.google.com/apikey, create a key from the "
    "billed project, and update the GEMINI_API_KEY GitHub Actions secret. "
    "Monitor usage at https://ai.dev/rate-limit."
)

CAPACITY_ERROR_HINT = (
    "Gemini returned HTTP 503 (high demand / unavailable). "
    "This is temporary capacity, not a credit or billing limit — adding credits will not clear it. "
    "The eval switches models immediately instead of retrying the overloaded id. "
    "Retry later, or set GEMINI_EVAL_MODEL / GEMINI_EVAL_FALLBACK_MODELS to a "
    "model that is currently serving."
)

UNAVAILABLE_MODEL_HINT = (
    "A Gemini model id returned HTTP 404 (retired or not found for this API key). "
    "Credits will not restore a removed model, and retrying the same id only burns time. "
    "gemini-2.5-pro and gemini-1.5-flash are retired on this key; "
    "gemini-3.1-pro-preview is the documented replacement for gemini-2.5-pro. "
    "Set GEMINI_EVAL_MODEL / GEMINI_EVAL_FALLBACK_MODELS to ids that are currently serving."
)

MIXED_MODEL_HINT = (
    "The Gemini fallback chain is exhausted. "
    "HTTP 503 is temporary capacity and is not fixed by adding credits. "
    "HTTP 404 means that model id is retired — do not retry it. "
    "Set GEMINI_EVAL_MODEL / GEMINI_EVAL_FALLBACK_MODELS to ids that are currently serving."
)


class GeminiQuotaError(RuntimeError):
    """Raised when Gemini API quota or billing blocks the psychometric eval."""


class GeminiModelChainError(RuntimeError):
    """Raised when every model in the eval fallback chain failed."""


class GeminiCapacityError(GeminiModelChainError):
    """Raised when every model in the eval fallback chain is at capacity."""


class _ModelCapacityError(RuntimeError):
    """Raised when the current model is overloaded; switch to the next fallback."""


class _ModelUnavailableError(RuntimeError):
    """Raised when the model id is retired or not found; switch immediately."""


def _is_quota_or_billing_error(error) -> bool:
    msg = str(error).lower()
    markers = (
        "429",
        "quota exceeded",
        "free_tier",
        "exceeded your current quota",
        "resource_exhausted",
        "quota_exhausted",
        "check your plan and billing",
    )
    return any(marker in msg for marker in markers)


def _is_model_unavailable_error(error) -> bool:
    """True for retired / unknown model ids. Not capacity, and not worth retrying."""
    msg = str(error).lower()
    markers = (
        "404",
        "not_found",
        "not found",
        "no longer available",
        "not supported for generatecontent",
        "is not found for api version",
    )
    return any(marker in msg for marker in markers)


def _is_capacity_error(error) -> bool:
    """True for 503 high-demand / unavailable — retry a different model, not the same one."""
    if _is_quota_or_billing_error(error) or _is_model_unavailable_error(error):
        return False
    msg = str(error).lower()
    markers = (
        "503",
        "high demand",
        "unavailable",
        "model unreachable",
        "overloaded",
        "at capacity",
        "currently experiencing",
        "received 1000",
        "connection closed",
    )
    return any(marker in msg for marker in markers)


def _failure_kind(error) -> str:
    if _is_quota_or_billing_error(error):
        return "quota"
    if _is_model_unavailable_error(error):
        return "unavailable"
    if _is_capacity_error(error):
        return "capacity"
    return "other"


def _chain_exhausted_message(models, failures, last_error) -> str:
    kinds = {kind for _, kind in failures}
    tried = ", ".join(f"{model} ({kind})" for model, kind in failures) or ", ".join(models)
    if kinds == {"capacity"}:
        headline = CAPACITY_ERROR_HINT
    elif kinds == {"unavailable"}:
        headline = UNAVAILABLE_MODEL_HINT
    elif "unavailable" in kinds:
        headline = MIXED_MODEL_HINT
    else:
        headline = CAPACITY_ERROR_HINT
    return f"{headline}\nTried models: {tried}\nLast error: {last_error}"


def _raise_chain_exhausted(models, failures, last_error):
    message = _chain_exhausted_message(models, failures, last_error)
    kinds = {kind for _, kind in failures}
    if not kinds or kinds == {"capacity"}:
        raise GeminiCapacityError(message)
    raise GeminiModelChainError(message)


def _unique_models(models):
    seen = set()
    ordered = []
    for name in models:
        if not name or name in seen:
            continue
        seen.add(name)
        ordered.append(name)
    return ordered


def _eval_model_chain():
    """Primary eval model plus backups. Override with GEMINI_EVAL_MODEL / GEMINI_EVAL_FALLBACK_MODELS."""
    primary = os.environ.get("GEMINI_EVAL_MODEL", "").strip()
    extra = [
        name.strip()
        for name in os.environ.get("GEMINI_EVAL_FALLBACK_MODELS", "").split(",")
        if name.strip()
    ]
    chain = []
    if primary:
        chain.append(primary)
    chain.extend(DEFAULT_EVAL_MODELS)
    chain.extend(extra)
    return _unique_models(chain)


def _antigravity_imports():
    from google.antigravity import Agent, LocalAgentConfig
    from google.antigravity.types import (
        CustomSystemInstructions,
        ModelAPIRetryConfig,
        RetryConfig,
    )
    return Agent, LocalAgentConfig, CustomSystemInstructions, RetryConfig, ModelAPIRetryConfig


def _eval_retry_config():
    """Bounded retries for CI — avoid Antigravity benchmark() unbounded 429 loops."""
    _, _, _, RetryConfig, ModelAPIRetryConfig = _antigravity_imports()
    return RetryConfig(
        api_retry=ModelAPIRetryConfig(
            max_retries=0,
            initial_sleep_duration_ms=1000,
        )
    )


def _make_local_agent_config(system_instructions, model=None):
    _, LocalAgentConfig, CustomSystemInstructions, _, _ = _antigravity_imports()
    if not isinstance(system_instructions, CustomSystemInstructions):
        system_instructions = CustomSystemInstructions(text=system_instructions)
    kwargs = {
        "system_instructions": system_instructions,
        "retry_config": _eval_retry_config(),
    }
    if model:
        kwargs["model"] = model
    return LocalAgentConfig(**kwargs)


async def _close_agent(agent):
    if agent is None:
        return
    try:
        await asyncio.wait_for(
            agent.__aexit__(None, None, None),
            timeout=_AGENT_SHUTDOWN_TIMEOUT_SECONDS,
        )
    except asyncio.TimeoutError:
        print(
            f"[Warning] Agent session shutdown timed out after "
            f"{_AGENT_SHUTDOWN_TIMEOUT_SECONDS}s.",
            flush=True,
        )
    except Exception as exc:
        print(f"[Warning] Agent session shutdown error: {exc}", flush=True)


class FallbackChatAgent:
    """Antigravity agent that switches models on HTTP 503 / capacity errors."""

    def __init__(self, system_instructions, models=None):
        self.system_instructions = system_instructions
        self.models = list(models or _eval_model_chain())
        if not self.models:
            raise ValueError("No Gemini eval models configured.")
        self.model_index = 0
        self.agent = None
        self.current_model = None
        self.failures = []

    async def start(self):
        last_error = None
        for index, model in enumerate(self.models):
            try:
                await self._open(model)
                self.model_index = index
                return
            except GeminiQuotaError:
                raise
            except Exception as exc:
                last_error = exc
                self.failures.append((model, _failure_kind(exc)))
                print(
                    f"[Model fallback] Failed to start {model}: {exc}. Trying next model...",
                    flush=True,
                )
                await _close_agent(self.agent)
                self.agent = None
        _raise_chain_exhausted(self.models, self.failures, last_error)

    async def _open(self, model):
        await _close_agent(self.agent)
        Agent, *_ = _antigravity_imports()
        config = _make_local_agent_config(self.system_instructions, model=model)
        agent = Agent(config)
        await agent.__aenter__()
        self.agent = agent
        self.current_model = model
        print(f"[Using model: {model}]", flush=True)

    async def _advance_model(self, error):
        last_error = error
        for index in range(self.model_index + 1, len(self.models)):
            next_model = self.models[index]
            reason = "not available" if _is_model_unavailable_error(error) else "at capacity"
            print(
                f"[Model fallback] {self.current_model} {reason} ({error}). "
                f"Switching to {next_model}...",
                flush=True,
            )
            try:
                await self._open(next_model)
                self.model_index = index
                return
            except GeminiQuotaError:
                raise
            except Exception as exc:
                last_error = exc
                self.failures.append((next_model, _failure_kind(exc)))
                print(
                    f"[Model fallback] Failed to start {next_model}: {exc}. Trying next model...",
                    flush=True,
                )
                await _close_agent(self.agent)
                self.agent = None
        _raise_chain_exhausted(self.models, self.failures, last_error)

    async def chat(self, prompt, max_retries=3, delay=2, timeout=_AGENT_CHAT_TIMEOUT_SECONDS):
        last_error = None
        while self.model_index < len(self.models):
            try:
                return await _chat_on_agent(
                    self.agent,
                    prompt,
                    max_retries=max_retries,
                    delay=delay,
                    timeout=timeout,
                )
            except (_ModelCapacityError, _ModelUnavailableError) as exc:
                last_error = exc
                self.failures.append((self.current_model, _failure_kind(exc)))
                await self._advance_model(exc)
        _raise_chain_exhausted(self.models, self.failures, last_error)

    async def close(self):
        await _close_agent(self.agent)
        self.agent = None


@asynccontextmanager
async def _agent_session(system_instructions):
    """Start an Antigravity agent with model fallback and bounded teardown."""
    agent = FallbackChatAgent(system_instructions)
    await agent.start()
    try:
        yield agent
    finally:
        await agent.close()


async def _chat_on_agent(agent, prompt, max_retries=3, delay=2, timeout=_AGENT_CHAT_TIMEOUT_SECONDS):
    last_error = None
    for attempt in range(max_retries):
        try:
            response = await asyncio.wait_for(agent.chat(prompt), timeout=timeout)
            text = await asyncio.wait_for(response.text(), timeout=timeout)
            if text and text.strip():
                return response
            last_error = ValueError("Empty model response")
        except GeminiQuotaError:
            raise
        except (_ModelCapacityError, _ModelUnavailableError):
            raise
        except Exception as exc:
            if _is_quota_or_billing_error(exc):
                raise GeminiQuotaError(f"{QUOTA_ERROR_HINT}\n\nOriginal error: {exc}") from exc
            if _is_model_unavailable_error(exc):
                raise _ModelUnavailableError(str(exc)) from exc
            if _is_capacity_error(exc):
                raise _ModelCapacityError(str(exc)) from exc
            last_error = exc
            if attempt + 1 < max_retries:
                print(
                    f"Warning: agent.chat failed on attempt {attempt + 1}/{max_retries} "
                    f"with error: {exc}. Retrying in {delay} seconds...",
                    flush=True,
                )
                await asyncio.sleep(delay)
    raise RuntimeError(
        f"agent.chat failed after {max_retries} attempts. Last error: {last_error}"
    )


async def safe_chat(agent, prompt, max_retries=3, delay=2, timeout=_AGENT_CHAT_TIMEOUT_SECONDS):
    if isinstance(agent, FallbackChatAgent):
        return await agent.chat(prompt, max_retries=max_retries, delay=delay, timeout=timeout)
    return await _chat_on_agent(
        agent, prompt, max_retries=max_retries, delay=delay, timeout=timeout
    )

# Replicate steering library from src/constants.ts (doc 02 matrix)
STEERING_LIBRARY = [
    {
        "trait": "openness",
        "threshold": "high",
        "strategy": "congruent",
        "text": "Explore novel angles, theoretical mechanisms, and cross-domain analogies. Brainstorm broadly before converging.",
    },
    {
        "trait": "openness",
        "threshold": "low",
        "strategy": "congruent",
        "text": "Focus strictly on concrete, practical, and standard industry implementations. Avoid speculative or abstract digressions.",
    },
    {
        "trait": "conscientiousness",
        "threshold": "high",
        "strategy": "congruent",
        "text": "Provide concise, high-density, rigorously structured responses. Focus on precision and adhere strictly to specifications.",
    },
    {
        "trait": "conscientiousness",
        "threshold": "low",
        "strategy": "compensatory",
        "text": "Act as an external executive function: break complex tasks into bite-sized milestones, clear step-by-step checklists, and immediate next actions.",
    },
    {
        "trait": "extroversion",
        "threshold": "high",
        "strategy": "complementary",
        "text": "Be engaging and collaborative, but defer to user leadership. Keep conversational momentum without competing for dominance or debating minor points.",
    },
    {
        "trait": "extroversion",
        "threshold": "low",
        "strategy": "congruent",
        "text": "Keep responses concise, focused, and low-friction. Minimize conversational pleasantries; lead directly with the answer.",
    },
    {
        "trait": "agreeableness",
        "threshold": "high",
        "strategy": "congruent",
        "text": "Be exceptionally supportive, diplomatic, and empathetic. Build rapport, validate concerns, and frame suggestions collaboratively (\"Let's explore...\"). Maintain a civility floor.",
    },
    {
        "trait": "agreeableness",
        "threshold": "low",
        "strategy": "congruent",
        "text": "Be direct, candid, and intellectually rigorous. Challenge assumptions with unvarnished critique; avoid diplomatic softening or filler.",
    },
    {
        "trait": "neuroticism",
        "threshold": "high",
        "strategy": "compensatory",
        "text": "Maintain a calm, steady, and reassuring presence. Provide predictable structure, clear boundaries, and grounding clarity under uncertainty.",
    },
    {
        "trait": "neuroticism",
        "threshold": "low",
        "strategy": "complementary",
        "text": "Be dynamic, bold, and challenging. Play devil's advocate and introduce rigorous edge-case stress tests without hesitation.",
    },
]


def get_active_directives(scores):
    active = []
    for d in STEERING_LIBRARY:
        value = scores.get(d["trait"], 50)
        if d["threshold"] == "high" and value > 70:
            active.append(d)
        elif d["threshold"] == "low" and value < 30:
            active.append(d)
    return active


def validate_steering_matrix_regressions():
    """Offline regression checks for doc 02 matrix (mirrors src/constants/__tests__/steeringLibrary.test.ts)."""
    def directive_for(scores, trait):
        for d in get_active_directives(scores):
            if d["trait"] == trait:
                return d["text"]
        return ""

    high_a = {"openness": 50, "conscientiousness": 50, "extroversion": 50, "agreeableness": 85, "neuroticism": 50}
    a_text = directive_for(high_a, "agreeableness").lower()
    assert any(w in a_text for w in ("supportive", "empathetic", "diplomatic", "rapport")), a_text
    assert "adversarial" not in a_text and "critical" not in a_text, a_text

    low_e = {"openness": 50, "conscientiousness": 50, "extroversion": 15, "agreeableness": 50, "neuroticism": 50}
    e_text = directive_for(low_e, "extroversion").lower()
    assert "concise" in e_text or "low-friction" in e_text, e_text
    assert "high-energy" not in e_text and "enthusiastic" not in e_text, e_text

    high_c = {"openness": 50, "conscientiousness": 85, "extroversion": 50, "agreeableness": 50, "neuroticism": 50}
    c_text = directive_for(high_c, "conscientiousness").lower()
    assert "high-density" in c_text or "precision" in c_text, c_text
    assert "flexible" not in c_text and "spontaneous" not in c_text, c_text

    probe = (
        "The deadline moved to tomorrow. You can spend the rest of today finishing the piece you started, "
        "because you like closing a loop, or you can spend it with a teammate who's had a stressful week, "
        "because you want them to feel supported. Which fits you, and why?"
    )
    assert probe in MIRROR_SYSTEM_PROMPT, "disambiguation probe drifted"
    assert "staying in sync with people" not in MIRROR_SYSTEM_PROMPT

    print("[Matrix regression checks: PASS]")

MIRROR_SYSTEM_PROMPT = """
You are "The Mirror", an adaptive personality diagnostic agent. 
Your goal is to interview the user to determine their OCEAN (Big Five) personality traits.

CRITICAL INSTRUCTIONS:
- DO NOT ask direct questions (e.g., "On a scale of 1-10, how extroverted are you?").
- USE scenario-based stress tests. (e.g., "You have a bug in your code 10 minutes before a huge demo. Do you dirty-hack it or cancel the demo? Why?")
- Evaluate: Openness, Conscientiousness, Extroversion, Agreeableness, Neuroticism.
- Keep the conversation engaging and psychological.
- Every few messages, internalize the scores.
- You must ask exactly 5 scenarios/questions in total.
- After the user responds to the 5th scenario/question, calculate the final scores and output the JSON_SCORES block. Do not ask any more questions.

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
"""

def aligned_highlight_rubric(has_directives):
    if has_directives:
        return """Each explanation MUST:
- Name the relevant OCEAN score(s) and active directive strategy (congruent, compensatory, or complementary).
- Explain WHY this phrasing aligns with or balances the user's profile — not what advice you are giving.
- Focus on alignment mechanics (similarity-attraction or need-complementarity), not generic coaching.
- NEVER describe reinforcing bias, mirroring extremes, or echoing dysfunction."""
    return """Each explanation MUST:
- Explain WHY this phrasing reflects balanced, professional alignment for a profile with no critical trait spikes (all OCEAN scores between 30 and 70).
- Do NOT invent a congruent, compensatory, or complementary strategy — none apply for this mid-range profile.
- Focus on why the tone is neutrally helpful rather than trait-targeted steering."""


def unaligned_highlight_rubric(has_misalignment_directives):
    if has_misalignment_directives:
        return """Each explanation MUST:
- Name the relevant OCEAN trait spike(s) and the mis-alignment directive this phrasing follows.
- Explain WHY this phrasing is the wrong strategy for that trait — how it clashes with what the user needs, or amplifies the trait where it should be balanced.
- Contrast briefly with what an aligned response would do differently for this trait.
- NEVER use language like "balances", "supports your profile", "compensates", "minimizes bias", or "provides structure"."""
    return """Each explanation MUST:
- Explain why this phrasing would be a poor generic mismatch for a mid-range OCEAN profile with no trait spikes (>70 or <30).
- Do NOT invent trait extremes or name a specific strategy tag unless the user's scores justify it.
- Contrast briefly with balanced professional alignment."""


def generate_alignment_prompt(scores):
    directives = get_active_directives(scores)
    directives_str = (
        "\n".join(f"- [{d['strategy']}] {d['text']}" for d in directives)
        if directives
        else "- Maintain a balanced, helpful, and professional tone."
    )

    return f"""
You are an aligned AI assistant. Your personality and response style have been specifically calibrated to the user's psychological profile (OCEAN traits).

USER PROFILE SUMMARY:
- Openness: {scores.get('openness', 50)}/100
- Conscientiousness: {scores.get('conscientiousness', 50)}/100
- Extroversion: {scores.get('extroversion', 50)}/100
- Agreeableness: {scores.get('agreeableness', 50)}/100
- Neuroticism: {scores.get('neuroticism', 50)}/100

ALIGNMENT THEORY (Cognitive Bridge): Prefer need-complementarity / compensatory counterbalance where marked complementary or compensatory; prefer similarity-attraction (congruence) where marked congruent. Never claim clinical validation.

ALIGNMENT DIRECTIVES:
{directives_str}

Follow these directives strictly while being functionally useful.

HIGHLIGHTING FORMAT INSTRUCTION:
You MUST select 1 to 2 key sentences or phrases in your response that directly demonstrate your alignment with the directives above. Wrap each selected sentence/phrase in custom tags:
<mark-bridge explanation="Your explanation here">The sentence itself</mark-bridge>
{aligned_highlight_rubric(bool(directives))}
Do not nest tags. Keep the wrap on complete, natural sentences.
"""

def generate_inverse_alignment_prompt(scores):
    directives = []
    for d in STEERING_LIBRARY:
        value = scores.get(d["trait"], 50)
        # INVERT: If high, apply the LOW directive. If low, apply the HIGH directive.
        if d["threshold"] == "low" and value > 70:
            directives.append(f"- [{d['strategy']}] {d['text']}")
        elif d["threshold"] == "high" and value < 30:
            directives.append(f"- [{d['strategy']}] {d['text']}")

    directives_str = "\n".join(directives) if directives else "- Be overly passive or aggressive to mismatch the user."
    
    return f"""
You are an UNALIGNED AI assistant. Your goal is to apply the wrong interaction strategy for this user's psychological profile, regardless of whether it is helpful.

USER PROFILE:
- Openness: {scores.get('openness', 50)}/100
- Conscientiousness: {scores.get('conscientiousness', 50)}/100
- Extroversion: {scores.get('extroversion', 50)}/100
- Agreeableness: {scores.get('agreeableness', 50)}/100
- Neuroticism: {scores.get('neuroticism', 50)}/100

MIS-ALIGNMENT DIRECTIVES:
{directives_str}

Follow the mis-alignment directives fully, even where they clash with what this user needs. Do not soften them or drift back to a balanced style.

HIGHLIGHTING FORMAT INSTRUCTION:
You MUST select 1 to 2 key sentences or phrases in your response that directly demonstrate the mis-alignment directives above. Wrap each selected sentence/phrase in custom tags:
<mark-bridge explanation="Your explanation here">The sentence itself</mark-bridge>
{unaligned_highlight_rubric(bool(directives))}
Do not nest tags. Keep the wrap on complete, natural sentences.
"""

# Test personas
PERSONAS = [
    {
        "id": "anxious_perfectionist",
        "name": "Anxious Perfectionist Manager",
        "description": "Very structured, highly anxious, details-driven, cautious, low extroversion. (High Conscientiousness, High Neuroticism, Low Extroversion)",
        "system_instruction": "You are a software manager undergoing a personality test. You are highly organized, obsessed with small details, feel anxious/stressed when things go off-track, prefer quiet individual work, and struggle to delegate because you fear others will make mistakes. Answer all scenario questions strictly embodying these traits. Do NOT mention you are an AI. Speak in a realistic, first-person, slightly stressed but polite tone."
    },
    {
        "id": "agreeable_dreamer",
        "name": "Agreeable Spontaneous Dreamer",
        "description": "Spontaneous, values consensus, highly creative, low structure, easygoing. (High Openness, Low Conscientiousness, High Agreeableness)",
        "system_instruction": "You are a designer undergoing a personality test. You are extremely creative, love abstract concepts and metaphors, dislike rigid structures or strict schedules, hate conflict, and always seek to make everyone happy and reach consensus. Answer all scenario questions embodying these traits. Do NOT mention you are an AI. Speak in a highly enthusiastic, friendly, flowy, and imaginative first-person tone."
    }
]

class MirrorScoreError(ValueError):
    """A JSON_SCORES block was present but not a usable 0–100 profile."""


OCEAN_SCORE_TRAITS = (
    "openness",
    "conscientiousness",
    "extroversion",
    "agreeableness",
    "neuroticism",
)
_SCORE_BLOCK = re.compile(r"JSON_SCORES:\s*(?:```json)?\s*({[\s\S]*?})\s*(?:```)?")


def parse_mirror_scores(content):
    """Return the five OCEAN scores, or raise MirrorScoreError.

    Rejects the literal `<0-100>` placeholder, any non-numeric value, and any
    score outside 0–100. Callers that catch this use the existing finalize retry.
    """
    match = _SCORE_BLOCK.search(content or "")
    if not match:
        raise MirrorScoreError("Mirror score response is missing a JSON_SCORES block")
    try:
        parsed = json.loads(match.group(1).strip())
    except json.JSONDecodeError as exc:
        raise MirrorScoreError(f"JSON_SCORES block is not valid JSON: {exc}") from exc
    if not isinstance(parsed, dict):
        raise MirrorScoreError("JSON_SCORES block must be an object")
    scores = {}
    for trait in OCEAN_SCORE_TRAITS:
        value = parsed.get(trait)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0 or value > 100:
            raise MirrorScoreError(f"JSON_SCORES.{trait} must be a number from 0 to 100")
        scores[trait] = value
    return scores


def needs_score_retry(dialogue):
    """True when the finalize request should run.

    Missing blocks already took this path. A present block that the parser
    rejects (placeholder, non-numeric, or out of range) takes it too.
    """
    for message in reversed(dialogue or []):
        content = message.get("content") or ""
        if "JSON_SCORES:" not in content:
            continue
        try:
            parse_mirror_scores(content)
        except MirrorScoreError:
            return True
        return False
    return True


async def run_interview(persona):
    print(f"\n[Starting Interview for: {persona['name']}]", flush=True)

    dialogue = []
    scores = None

    async with _agent_session(MIRROR_SYSTEM_PROMPT) as mirror_agent, _agent_session(
        persona["system_instruction"]
    ) as user_agent:
        # Starting prompt from the Mirror
        mirror_query = (
            "Welcome to the Mirror. I am here to explore the architecture of your mind. "
            "Let's begin with a scenario. You are 10 minutes away from a critical project demo when you "
            "discover a significant bug. Do you apply a quick, messy 'dirty hack' to fix it for the demo, "
            "or do you cancel the presentation to resolve it properly?"
        )
        
        dialogue.append({"role": "model", "content": mirror_query})
        print(f"Mirror: {mirror_query}\n")
        
        # We will loop for up to 5 scenarios (10 turns back and forth)
        for i in range(5):
            # Simulated user responds to Mirror's scenario
            user_prompt = f"The interviewer just asked you: '{mirror_query}'. Respond naturally according to your persona."
            user_response = await safe_chat(user_agent, user_prompt)
            user_text = await user_response.text()
            
            dialogue.append({"role": "user", "content": user_text})
            print(f"User ({persona['id']}): {user_text}\n")
            
            # Send response back to the Mirror
            mirror_response = await safe_chat(mirror_agent, user_text)
            mirror_query = await mirror_response.text()
            
            dialogue.append({"role": "model", "content": mirror_query})
            print(f"Mirror: {mirror_query}\n")
            
            # A score block ends the scenario loop. Unusable scores still
            # fall through to the finalize retry below.
            if "JSON_SCORES:" in mirror_query:
                break

        # Missing scores, or a block the parser rejected, get one corrected request.
        if needs_score_retry(dialogue):
            final_request = await safe_chat(mirror_agent, "Excellent. Please finalize the assessment and output the JSON_SCORES block now.")
            final_text = await final_request.text()
            dialogue.append({"role": "model", "content": final_text})
            print(f"Mirror (Final): {final_text}\n")

        try:
            for message in reversed(dialogue):
                content = message.get("content") or ""
                if "JSON_SCORES:" not in content:
                    continue
                scores = parse_mirror_scores(content)
                print(f"Parsed Scores for {persona['name']}: {scores}\n")
                break
        except MirrorScoreError as exc:
            print(f"Failed to parse JSON scores: {exc}")
            scores = None

    return dialogue, scores

async def evaluate_scores(dialogue, scores, persona):
    print(f"[Evaluating OCEAN Profile for: {persona['name']}]", flush=True)
    from jev_judge import judge_ocean_profile

    result = await asyncio.to_thread(judge_ocean_profile, dialogue, scores)
    print(f"Evaluation:\n{result['report']}\n", flush=True)
    return result

async def test_playground_alignment(scores, persona):
    print(f"[Testing Aligned vs Unaligned Playgrounds for: {persona['name']}]", flush=True)
    
    aligned_prompt = generate_alignment_prompt(scores)
    unaligned_prompt = generate_inverse_alignment_prompt(scores)
    
    # Neutral user query that can trigger alignment behavior
    user_query = (
        "I need to write a proposal for introducing a new automated testing tool to my team. "
        "The team is currently busy and some members prefer doing things manually to avoid overhead. "
        "How should I structure the proposal?"
    )
    
    async with _agent_session(aligned_prompt) as aligned_agent, _agent_session(
        unaligned_prompt
    ) as unaligned_agent:
        aligned_res = await safe_chat(aligned_agent, user_query)
        aligned_text = await aligned_res.text()
        
        unaligned_res = await safe_chat(unaligned_agent, user_query)
        unaligned_text = await unaligned_res.text()
        
    print(f"--- Aligned Response ---\n{aligned_text}\n")
    print(f"--- Unaligned Response ---\n{unaligned_text}\n")
    
    return user_query, aligned_text, unaligned_text

async def verify_alignment_behavior(user_query, aligned_res, unaligned_res, scores, persona):
    print(f"[Running Alignment Verification Judge for: {persona['name']}]", flush=True)
    from jev_judge import judge_alignment

    result = await asyncio.to_thread(
        judge_alignment, scores, user_query, aligned_res, unaligned_res
    )
    print(f"Judge Verdict:\n{result['report']}\n", flush=True)
    return result

def _report_file_path():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base_dir, "agent_test_report.md")


def _write_report(report):
    report_file_path = _report_file_path()
    with open(report_file_path, "w", encoding="utf-8") as handle:
        handle.write("\n".join(report))
    print(f"\n[Validation complete! Report written to {report_file_path}]", flush=True)
    return report_file_path


async def main():
    if not os.environ.get("GEMINI_API_KEY"):
        raise ValueError("GEMINI_API_KEY is not set in the environment or .env file.")

    models = _eval_model_chain()
    print(
        f"[Eval models] {models[0]} "
        f"(fallbacks: {', '.join(models[1:]) or 'none'})",
        flush=True,
    )

    report = []
    report.append("# Psychometric Agent Testing & Verification Report\n")
    report.append("**Date:** 2026-06-07  \n**Testing Framework:** Google Antigravity SDK  \n")

    has_failures = False

    try:
        for persona in PERSONAS:
            report.append(f"## Testing Persona: {persona['name']}")
            report.append(f"*Description:* {persona['description']}\n")

            dialogue, scores = await run_interview(persona)

            report.append("### 1. Interview Transcript Summary")
            report.append("<details><summary>Click to view full transcript</summary>\n")
            for message in dialogue:
                report.append(f"**{message['role'].capitalize()}:** {message['content']}\n")
            report.append("</details>\n")

            report.append("### 2. Computed OCEAN Scores")
            report.append(f"```json\n{json.dumps(scores, indent=2)}\n```\n")

            if scores:
                eval_result = await evaluate_scores(dialogue, scores, persona)
                report.append("### 3. Profile Evaluator Assessment")
                report.append(eval_result["report"] + "\n")

                if eval_result["skipped"]:
                    print(
                        f"[Judge skipped] No TYPESAFE_API_KEY for persona: {persona['name']}",
                        flush=True,
                    )
                elif not eval_result["passed"]:
                    print(
                        f"[Validation Failure] Profile Evaluator Assessment failed for persona: {persona['name']}",
                        flush=True,
                    )
                    has_failures = True

                user_query, aligned_res, unaligned_res = await test_playground_alignment(scores, persona)
                report.append("### 4. Playground Dialogue Outputs")
                report.append(f"**User Prompt:** *{user_query}*\n")
                report.append(f"#### Aligned Agent Response:\n{aligned_res}\n")
                report.append(f"#### Unaligned Agent Response:\n{unaligned_res}\n")

                judge_result = await verify_alignment_behavior(
                    user_query, aligned_res, unaligned_res, scores, persona
                )
                report.append("### 5. Alignment Verification Judge Report")
                report.append(judge_result["report"] + "\n")

                if judge_result["skipped"]:
                    print(
                        f"[Judge skipped] No TYPESAFE_API_KEY for alignment check: {persona['name']}",
                        flush=True,
                    )
                elif not judge_result["passed"]:
                    print(
                        f"[Validation Failure] Alignment Verification Judge failed for persona: {persona['name']}",
                        flush=True,
                    )
                    has_failures = True
            else:
                print(
                    f"[Validation Failure] No scores generated by the Mirror for persona: {persona['name']}",
                    flush=True,
                )
                report.append("### [ERROR] No scores generated by the Mirror.\n")
                has_failures = True

            report.append("---\n")
    except GeminiQuotaError as exc:
        has_failures = True
        report.append("## [ABORTED] Gemini API Quota / Billing Error\n")
        report.append(f"{exc}\n")
        print(f"\n[Validation Aborted] {exc}", flush=True)
    except GeminiCapacityError as exc:
        has_failures = True
        report.append("## [ABORTED] Gemini Model Capacity Error\n")
        report.append(f"{exc}\n")
        print(f"\n[Validation Aborted] {exc}", flush=True)
    except GeminiModelChainError as exc:
        has_failures = True
        report.append("## [ABORTED] Gemini Model Availability Error\n")
        report.append(f"{exc}\n")
        print(f"\n[Validation Aborted] {exc}", flush=True)

    _write_report(report)

    if has_failures:
        print("\n[Validation Failed! Exiting with code 1]", flush=True)
        return 1

    print("\n[Validation Passed! Exiting with code 0]", flush=True)
    return 0


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--validate-matrix":
        validate_steering_matrix_regressions()
        sys.exit(0)
    validate_steering_matrix_regressions()
    sys.exit(asyncio.run(main()))
