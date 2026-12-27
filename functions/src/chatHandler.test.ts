import { describe, expect, it, vi } from "vitest";
import { handleChat, GeminiClient } from "./chatHandler";
import { handleJudge } from "./judgeHandler";
import { GateError } from "./gate";
import { costMicrosForUsage } from "./pricing";
import { usageFromChunks, buildUsageRecord, usageLogLine, UsageRecord } from "./usageLog";

function mockRes() {
  let statusCode = 0;
  let payload: unknown;
  let headersSent = false;
  const chunks: string[] = [];
  return {
    get headersSent() {
      return headersSent;
    },
    status(code: number) {
      statusCode = code;
      return {
        json(body: unknown) {
          payload = body;
        },
        send(body: unknown) {
          payload = body;
        },
      };
    },
    writeHead(code: number) {
      statusCode = code;
      headersSent = true;
    },
    flushHeaders() {
      chunks.push("FLUSH_HEADERS");
    },
    flush() {
      chunks.push("FLUSH");
    },
    write(chunk: string) {
      chunks.push(chunk);
    },
    end() {},
    snapshot() {
      return { statusCode, payload, chunks, headersSent };
    },
  };
}

describe("usage records", () => {
  it("keeps the last usageMetadata and drops message content", () => {
    expect(usageFromChunks([
      { text: "secret prompt", usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } },
      { usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4, thoughtsTokenCount: 7 } },
    ])).toEqual({ promptTokens: 9, completionTokens: 11, thoughtsTokenCount: 7 });

    const record = buildUsageRecord({
      uid: "u",
      sessionId: "s",
      reservationId: "iv_1",
      feature: "mirror",
      model: "gemini-2.5-flash",
      promptTokens: 9,
      completionTokens: 4,
    });
    expect(Object.keys(record).sort()).toEqual([
      "aborted",
      "completionTokens",
      "costMicros",
      "feature",
      "model",
      "promptTokens",
      "reservationId",
      "sessionId",
      "thinkingBudget",
      "thoughtsTokenCount",
      "uid",
    ]);
    expect(record.thoughtsTokenCount).toBe(0);
    expect(record.thinkingBudget).toBeNull();
    expect(record.aborted).toBe(false);
    expect(record.costMicros).toBe(costMicrosForUsage({
      model: "gemini-2.5-flash",
      promptTokens: 9,
      completionTokens: 4,
    }));
    expect(JSON.stringify(record)).not.toContain("secret");
    const dirty = {
      ...record,
      apiKey: "typesafe-test-key",
      content: "secret prompt",
    } as UsageRecord;
    const line = usageLogLine(dirty);
    expect(Object.keys(line).sort()).toEqual([
      "aborted",
      "completionTokens",
      "costMicros",
      "feature",
      "model",
      "promptTokens",
      "reservationId",
      "thinkingBudget",
      "thoughtsTokenCount",
      "uid",
    ]);
    const serialized = JSON.stringify(line);
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("typesafe-test-key");
    expect(serialized).not.toContain("\n");
  });
});

describe("handleChat", () => {
  it("stops before Gemini when the gate denies the caller", async () => {
    const generateContent = vi.fn();
    const res = mockRes();
    await handleChat({ method: "POST", body: { messages: [] } }, res, {
      guard: async () => {
        throw new GateError(401, "unauthenticated", "Sign in to save your progress.");
      },
      ai: { models: { generateContent, generateContentStream: vi.fn() } },
      logUsage: vi.fn(),
    });
    expect(generateContent).not.toHaveBeenCalled();
    expect(res.snapshot().statusCode).toBe(401);
    expect(res.snapshot().payload).toEqual({ error: "Sign in to save your progress.", code: "unauthenticated" });
  });

  it("logs the model that answered, including a fallback", async () => {
    const logUsage = vi.fn(async () => {});
    const generateContent = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("404 not found"), { status: 404 }))
      .mockResolvedValueOnce({
        text: "answered",
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 3 },
      });
    const res = mockRes();
    await handleChat({
      method: "POST",
      body: {
        messages: [{ role: "user", content: "private diary text" }],
        modelName: "gemini-2.5-pro",
        feature: "mirror",
        sessionId: "sess-1",
      },
    }, res, {
      guard: async () => ({
        uid: "user-1",
        email: "a@example.com",
        email_verified: true,
        feature: "mirror",
        sessionId: "sess-1",
        reservationId: "iv_mirror_1",
      }),
      ai: { models: { generateContent, generateContentStream: vi.fn() } } as GeminiClient,
      logUsage,
    });
    expect(res.snapshot().payload).toMatchObject({ text: "answered", model: "gemini-2.5-flash" });
    expect(generateContent).toHaveBeenNthCalledWith(1, expect.objectContaining({
      model: "gemini-2.5-pro",
      config: expect.objectContaining({ systemInstruction: undefined }),
    }));
    expect(generateContent.mock.calls[0][0].config.thinkingConfig).toBeUndefined();
    expect(generateContent.mock.calls[0][0].config.abortSignal).toBeInstanceOf(AbortSignal);
    expect(generateContent).toHaveBeenNthCalledWith(2, expect.objectContaining({
      model: "gemini-2.5-flash",
      config: expect.objectContaining({ thinkingConfig: { thinkingBudget: 0 } }),
    }));
    expect(logUsage).toHaveBeenCalledWith({
      uid: "user-1",
      sessionId: "sess-1",
      reservationId: "iv_mirror_1",
      feature: "mirror",
      model: "gemini-2.5-flash",
      promptTokens: 12,
      completionTokens: 3,
      thoughtsTokenCount: 0,
      thinkingBudget: 0,
      aborted: false,
      costMicros: costMicrosForUsage({
        model: "gemini-2.5-flash",
        promptTokens: 12,
        completionTokens: 3,
      }),
    });
    expect(JSON.stringify(logUsage.mock.calls)).not.toContain("private diary");
  });

  it("reads usageMetadata from the last stream chunk", async () => {
    const logUsage = vi.fn(async () => {});
    async function* chunks() {
      yield { text: "Hello", usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1 } };
      yield { text: " there", usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 6 } };
    }
    const res = mockRes();
    await handleChat({
      method: "POST",
      body: { messages: [{ role: "user", content: "hi" }], stream: true, modelName: "gemini-2.5-flash" },
    }, res, {
      guard: async () => ({
        uid: "user-1",
        email: null,
        email_verified: false,
        feature: "playground-aligned",
        sessionId: null,
        reservationId: "bad id",
      }),
      ai: {
        models: {
          generateContent: vi.fn(),
          generateContentStream: vi.fn(async () => chunks()),
        },
      },
      logUsage,
    });
    expect(res.snapshot().chunks.join("")).toContain("[DONE]");
    expect(logUsage).toHaveBeenCalledWith(expect.objectContaining({
      model: "gemini-2.5-flash",
      promptTokens: 8,
      completionTokens: 6,
      thoughtsTokenCount: 0,
      thinkingBudget: null,
      feature: "playground-aligned",
      sessionId: null,
      reservationId: null,
    }));
  });

  it("uses budget 0 on a mirror flash question turn and the env budget on the scoring turn", async () => {
    const previous = process.env.MIRROR_FINAL_THINKING_BUDGET;
    process.env.MIRROR_FINAL_THINKING_BUDGET = "256";
    try {
      const logUsage = vi.fn(async () => {});
      const generateContentStream = vi.fn(async () => (async function* () {
        yield {
          text: "next",
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, thoughtsTokenCount: 5 },
        };
      })());
      const guard = async () => ({
        uid: "user-1",
        email: null,
        email_verified: false,
        feature: "mirror",
        sessionId: "sess",
        reservationId: "iv_1",
      });
      const ai = { models: { generateContent: vi.fn(), generateContentStream } } as GeminiClient;

      const question = mockRes();
      await handleChat({
        method: "POST",
        body: {
          stream: true,
          modelName: "gemini-2.5-flash",
          feature: "mirror",
          turnIndex: 5,
          isFinalTurn: true,
          messages: [{ role: "user", content: "only one answer" }],
        },
      }, question, { guard, ai, logUsage });
      expect(generateContentStream).toHaveBeenLastCalledWith(expect.objectContaining({
        config: expect.objectContaining({ thinkingConfig: { thinkingBudget: 0 } }),
      }));
      expect(logUsage).toHaveBeenLastCalledWith(expect.objectContaining({
        thinkingBudget: 0,
        thoughtsTokenCount: 5,
        completionTokens: 7,
        costMicros: costMicrosForUsage({
          model: "gemini-2.5-flash",
          promptTokens: 10,
          completionTokens: 7,
        }),
      }));

      const scoring = mockRes();
      await handleChat({
        method: "POST",
        body: {
          stream: true,
          modelName: "gemini-2.5-flash",
          feature: "mirror",
          turnIndex: 1,
          isFinalTurn: false,
          messages: Array.from({ length: 5 }, () => ({ role: "user", content: "answer" })),
        },
      }, scoring, { guard, ai, logUsage });
      expect(generateContentStream).toHaveBeenLastCalledWith(expect.objectContaining({
        config: expect.objectContaining({ thinkingConfig: { thinkingBudget: 256 } }),
      }));
      expect(logUsage).toHaveBeenLastCalledWith(expect.objectContaining({
        thinkingBudget: 256,
        thoughtsTokenCount: 5,
        completionTokens: 7,
      }));
    } finally {
      if (previous === undefined) delete process.env.MIRROR_FINAL_THINKING_BUDGET;
      else process.env.MIRROR_FINAL_THINKING_BUDGET = previous;
    }
  });

  it("flushes SSE headers before the first model chunk", async () => {
    const res = mockRes();
    let headersBeforeChunk = false;
    const iterator = {
      async next() {
        headersBeforeChunk = res.snapshot().headersSent;
        calls += 1;
        if (calls === 1) {
          return { value: { text: "Hi" }, done: false as const };
        }
        return { value: undefined, done: true as const };
      },
    };
    let calls = 0;
    await handleChat({
      method: "POST",
      body: { stream: true, messages: [{ role: "user", content: "hi" }], modelName: "gemini-2.5-flash" },
    }, res, {
      guard: async () => ({
        uid: "user-1",
        email: null,
        email_verified: false,
        feature: "chat",
        sessionId: null,
        reservationId: null,
      }),
      ai: {
        models: {
          generateContent: vi.fn(),
          generateContentStream: vi.fn(async () => ({
            [Symbol.asyncIterator]: () => iterator,
          })),
        },
      },
      logUsage: vi.fn(async () => {}),
    });
    expect(headersBeforeChunk).toBe(true);
    const body = res.snapshot().chunks.join("");
    expect(body.indexOf("FLUSH_HEADERS")).toBeLessThan(body.indexOf("Hi"));
    expect(body).toContain(": keep-alive");
    expect(body).toContain("[DONE]");
  });

  it("emits an SSE error when the model fails after headers are sent", async () => {
    const res = mockRes();
    const iterator = {
      async next() {
        throw Object.assign(new Error("503 high demand"), { status: 503 });
      },
    };
    await handleChat({
      method: "POST",
      body: { stream: true, messages: [{ role: "user", content: "hi" }], modelName: "gemini-2.5-flash" },
    }, res, {
      guard: async () => ({
        uid: "user-1",
        email: null,
        email_verified: false,
        feature: "chat",
        sessionId: null,
        reservationId: null,
      }),
      ai: {
        models: {
          generateContent: vi.fn(),
          generateContentStream: vi.fn(async () => ({
            [Symbol.asyncIterator]: () => iterator,
          })),
        },
      },
      logUsage: vi.fn(async () => {}),
    });
    expect(res.snapshot().headersSent).toBe(true);
    const payload = res.snapshot().chunks.join("");
    expect(payload).toContain("\"error\"");
    expect(payload).toContain("high demand");
    expect(res.snapshot().statusCode).toBe(200);
  });

  it("aborts the Gemini stream on req close and logs chunks seen so far", async () => {
    const res = mockRes();
    const listeners: Array<() => void> = [];
    let signal: AbortSignal | undefined;
    let returned = false;
    let blocked = false;
    let calls = 0;
    const iterator = {
      async next() {
        calls += 1;
        if (calls === 1) {
          return {
            value: {
              text: "Hi",
              usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2, thoughtsTokenCount: 3 },
            },
            done: false as const,
          };
        }
        await new Promise((_resolve, reject) => {
          blocked = true;
          signal?.addEventListener("abort", () => {
            reject(Object.assign(new Error("This operation was aborted"), { name: "AbortError" }));
          });
        });
        return { value: undefined, done: true as const };
      },
      async return() {
        returned = true;
        return { value: undefined, done: true as const };
      },
    };
    const logUsage = vi.fn(async () => {});
    const pending = handleChat({
      method: "POST",
      on(event, listener) {
        if (event === "close") listeners.push(listener);
      },
      body: {
        stream: true,
        messages: [{ role: "user", content: "hi" }],
        modelName: "gemini-2.5-flash",
      },
    }, res, {
      guard: async () => ({
        uid: "user-1",
        email: null,
        email_verified: false,
        feature: "chat",
        sessionId: null,
        reservationId: null,
      }),
      ai: {
        models: {
          generateContent: vi.fn(),
          generateContentStream: vi.fn(async (request: { config?: { abortSignal?: AbortSignal } }) => {
            signal = request.config?.abortSignal;
            return { [Symbol.asyncIterator]: () => iterator };
          }),
        },
      },
      logUsage,
    });

    await vi.waitUntil(() => blocked);
    expect(listeners).toHaveLength(1);
    listeners[0]();
    await pending;

    expect(signal?.aborted).toBe(true);
    expect(returned).toBe(true);
    expect(logUsage).toHaveBeenCalledTimes(1);
    expect(logUsage).toHaveBeenCalledWith(expect.objectContaining({
      aborted: true,
      promptTokens: 4,
      completionTokens: 5,
      thoughtsTokenCount: 3,
      thinkingBudget: null,
    }));
    expect(res.snapshot().chunks.join("")).not.toContain("[DONE]");
    expect(res.snapshot().chunks.join("")).toContain("Hi");
  });
});

describe("handleJudge", () => {
  it("logs a judge call without token counts or conversation state", async () => {
    const logUsage = vi.fn(async () => {});
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ answers: { openness: { type: "noul" } }, model: "jev-latest" }),
    }));
    const res = mockRes();
    await handleJudge({
      method: "POST",
      body: {
        state: "the user said something private",
        questions: { openness: { type: "noul", instructions: "Check the score." } },
        feature: "mirror",
        sessionId: "sess-9",
      },
    }, res, {
      guard: async () => ({
        uid: "user-1",
        email: "a@example.com",
        email_verified: true,
        feature: "mirror",
        sessionId: "sess-9",
        reservationId: "iv_mirror_1",
      }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      apiKey: "typesafe-test-key",
      logUsage,
    });
    expect(res.snapshot().statusCode).toBe(200);
    expect(logUsage).toHaveBeenCalledWith(expect.objectContaining({
      feature: "judge",
      model: "jev-latest",
      promptTokens: 0,
      completionTokens: 0,
      costMicros: 0,
      sessionId: "sess-9",
      reservationId: "iv_mirror_1",
      uid: "user-1",
    }));
    expect(JSON.stringify(logUsage.mock.calls)).not.toContain("private");
    expect(JSON.stringify(logUsage.mock.calls)).not.toContain("typesafe-test-key");
  });

  it("does not call Typesafe when the gate returns 401", async () => {
    const fetchImpl = vi.fn();
    const res = mockRes();
    await handleJudge({ method: "POST", body: { state: "x", questions: {} } }, res, {
      guard: async () => {
        throw new GateError(401, "unauthenticated", "Sign in to save your progress.");
      },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      apiKey: "typesafe-test-key",
      logUsage: vi.fn(),
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(res.snapshot().payload).toMatchObject({ code: "unauthenticated" });
  });

  it("tries the next model after an unclassified error only for a scoring call", async () => {
    const run = async (scoring: boolean) => {
      const generateContent = vi.fn()
        .mockRejectedValueOnce(new Error("400 INVALID_ARGUMENT"))
        .mockResolvedValue({ text: "{}" });
      const guard = vi.fn().mockResolvedValue({
        uid: "user-1", email: null, email_verified: false, feature: "mirror", sessionId: null, reservationId: null,
      });
      const ai = { models: { generateContent, generateContentStream: vi.fn() } } as GeminiClient;
      const body = { feature: "mirror", scoring, modelName: "gemini-3.8-flash", messages: [{ role: "user", content: "answer" }] };
      await handleChat({ method: "POST", body }, mockRes(), { guard, ai, logUsage: vi.fn() });
      return generateContent.mock.calls.map((args) => args[0].model);
    };
    expect(await run(true)).toEqual(["gemini-3.8-flash", "gemini-2.5-flash"]);
    expect(await run(false)).toEqual(["gemini-3.8-flash"]);
  });

  it("asks for JSON at temperature 0 only for a Mirror scoring call", async () => {
    const generateContent = vi.fn().mockResolvedValue({ text: "{}" });
    const ai = { models: { generateContent, generateContentStream: vi.fn() } } as GeminiClient;
    const call = async (feature: string, scoring: unknown, modelName?: string) => {
      const guard = vi.fn().mockResolvedValue({
        uid: "user-1", email: null, email_verified: false, feature, sessionId: null, reservationId: null,
      });
      const body = { feature, scoring, modelName, messages: [{ role: "user", content: "answer" }] };
      await handleChat({ method: "POST", body }, mockRes(), { guard, ai, logUsage: vi.fn() });
      return generateContent.mock.lastCall?.[0].config;
    };
    expect(await call("mirror", true)).toMatchObject({ temperature: 0, responseMimeType: "application/json" });
    expect(await call("mirror", undefined)).not.toHaveProperty("temperature");
    expect(await call("bridge", true)).not.toHaveProperty("responseMimeType");
    expect(await call("mirror", true, "gemini-3.8-flash")).toMatchObject({ thinkingConfig: { thinkingLevel: "LOW" } });
    expect(await call("mirror", undefined, "gemini-3.8-flash")).not.toHaveProperty("thinkingConfig");
  });
});
