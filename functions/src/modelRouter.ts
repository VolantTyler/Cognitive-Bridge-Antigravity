/**
 * Shared Gemini model routing for the chat proxy and the web client.
 *
 * HTTP 503 is capacity (high demand). Adding credits does not clear it.
 * HTTP 404 / "no longer available" means the model id is retired. Credits do not restore it.
 * HTTP 429 / quota / billing is the only case where adding credits helps.
 *
 * Retired ids observed on the project key (do not use them as backups):
 * - gemini-2.5-pro: 404 "no longer available to new users" (API names gemini-3.1-pro-preview)
 * - gemini-1.5-flash: 404 not found for generateContent
 */

export const LIVE_GEMINI_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-3.1-pro-preview",
  "gemini-3.8-flash",
] as const;

export const DEFAULT_GEMINI_MODEL = LIVE_GEMINI_MODELS[0];

/**
 * Reads the finished interview. In the 2026-12-25 comparison it put more strong
 * and average traits in the right range than gemini-2.5-flash-lite did.
 */
export const MIRROR_SCORER_MODEL = "gemini-3.8-flash";

/** Ids a caller may request. Legacy ids are attempted once, then the live chain. */
export const REQUESTABLE_GEMINI_MODELS = [
  ...LIVE_GEMINI_MODELS,
  "gemini-2.5-pro",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
] as const;

export type ModelFailureKind = "capacity" | "unavailable" | "quota" | "auth" | "other";

export interface ModelFailure {
  model: string;
  kind: ModelFailureKind;
}

export function normalizeModelName(name: string | undefined | null): string {
  const cleaned = String(name || "").trim().replace(/^models\//, "");
  return cleaned || DEFAULT_GEMINI_MODEL;
}

export function buildModelChain(requestedModel?: string | null): string[] {
  const requested = normalizeModelName(requestedModel);
  const chain: string[] = [];
  const push = (model: string) => {
    if (model && !chain.includes(model)) chain.push(model);
  };
  push(requested);
  for (const model of LIVE_GEMINI_MODELS) push(model);
  return chain.slice(0, 6);
}

export function isRequestableModel(model: string): boolean {
  return (REQUESTABLE_GEMINI_MODELS as readonly string[]).includes(normalizeModelName(model));
}

export function errorText(error: unknown): string {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const anyErr = error as {
      status?: unknown;
      code?: unknown;
      message?: unknown;
      error?: { message?: unknown; status?: unknown; code?: unknown };
    };
    return [
      anyErr.status,
      anyErr.code,
      anyErr.message,
      anyErr.error?.status,
      anyErr.error?.code,
      anyErr.error?.message,
    ]
      .filter((part) => part !== undefined && part !== null && String(part).length > 0)
      .join(" ");
  }
  return String(error);
}

function includesAny(msg: string, markers: string[]): boolean {
  return markers.some((marker) => msg.includes(marker));
}

export function classifyModelError(error: unknown): ModelFailureKind {
  const msg = errorText(error).toLowerCase();
  if (!msg) return "other";

  if (includesAny(msg, [
    "429",
    "quota",
    "resource_exhausted",
    "resource exhausted",
    "exceeded your current quota",
    "check your plan and billing",
    "spending cap",
  ])) {
    return "quota";
  }

  if (includesAny(msg, [
    "403",
    "api key",
    "permission denied",
    "unauthenticated",
    "credentials",
  ])) {
    return "auth";
  }

  // Retired ids must win over capacity markers. A 404 retry often closes the
  // websocket ("received 1000"), and "no longer available" is not UNAVAILABLE.
  if (includesAny(msg, [
    "404",
    "not_found",
    "not found",
    "no longer available",
    "not supported for generatecontent",
    "is not allowed",
    "not allowed",
  ])) {
    return "unavailable";
  }

  if (includesAny(msg, [
    "503",
    "high demand",
    "unavailable",
    "overloaded",
    "at capacity",
    "currently experiencing",
    "received 1000",
    "connection closed",
  ])) {
    return "capacity";
  }

  return "other";
}

export function chainExhaustedMessage(failures: ModelFailure[]): string {
  const kinds = new Set(failures.map((failure) => failure.kind));
  const tried = failures.map((failure) => `${failure.model} (${failure.kind})`).join(", ") || "none";

  if (kinds.size === 1 && kinds.has("quota")) {
    return `Gemini quota or billing blocked every attempt (${tried}). Adding credits or raising quota will fix this.`;
  }
  if (kinds.size === 1 && kinds.has("auth")) {
    return `Gemini rejected credentials or project permissions (${tried}). This is not a capacity error and is not fixed by retries.`;
  }
  if (kinds.size === 1 && kinds.has("unavailable")) {
    return `Gemini model ids are retired or not found (${tried}). Adding credits will not restore a removed model.`;
  }
  if (kinds.has("capacity") && kinds.has("unavailable")) {
    return `Gemini fallback chain exhausted (${tried}). HTTP 503 is temporary capacity and is not fixed by credits. HTTP 404 means that model id is retired.`;
  }
  if (kinds.has("capacity")) {
    return `Gemini is at capacity (${tried}). HTTP 503 is temporary high demand and is not fixed by adding credits.`;
  }
  return `Gemini request failed (${tried}).`;
}

export function terminalModelMessage(kind: ModelFailureKind): string {
  if (kind === "quota") {
    return "Error connecting to the stream. Gemini quota or billing blocked the request. Raising the quota or adding credits will fix this.";
  }
  if (kind === "auth") {
    return "Error connecting to the stream. Gemini rejected the credentials or project permissions. This is not a capacity error.";
  }
  if (kind === "unavailable") {
    return "Error connecting to the stream. The Gemini model is retired or not found (HTTP 404). Adding credits will not restore a removed model.";
  }
  if (kind === "capacity") {
    return "Error connecting to the stream. Gemini is at capacity (HTTP 503 high demand). This is temporary and is not fixed by adding credits.";
  }
  return "Error connecting to the stream.";
}

export function httpStatusForKind(kind: ModelFailureKind): number {
  if (kind === "quota") return 429;
  if (kind === "auth") return 403;
  if (kind === "unavailable") return 404;
  if (kind === "capacity") return 503;
  return 500;
}

export function dominantFailureKind(failures: ModelFailure[]): ModelFailureKind {
  const kinds = failures.map((failure) => failure.kind);
  if (kinds.includes("quota")) return "quota";
  if (kinds.includes("auth")) return "auth";
  if (kinds.includes("capacity")) return "capacity";
  if (kinds.includes("unavailable")) return "unavailable";
  return "other";
}
