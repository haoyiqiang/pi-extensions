import assert from "node:assert/strict";
import test from "node:test";
import { registerSessionResourceCleanup } from "@earendil-works/pi-ai";
import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";
import {
  createModelRequester,
  requiresOpencodeSession,
  resolveRequestSessionId,
  type ModelRequestContext,
  type ModelRequestCompletion,
} from "../src/model-request.ts";

const opencodeGoModel = { api: "openai-responses", provider: "opencode-go", baseUrl: "https://opencode.ai/zen/go/v1" };
const zenModel = { api: "openai-responses", provider: "custom-zen", baseUrl: "https://opencode.ai/zen/v1" };
const openaiModel = { api: "openai-responses", provider: "openai", baseUrl: "https://api.openai.com/v1" };
const codexModel = { api: "openai-codex-responses", provider: "openai-codex", baseUrl: "https://chatgpt.com/backend-api/codex" };

const TEST_CONTEXT = { messages: [] } as unknown as Context;
const TEST_REPLY = { role: "assistant", content: [] } as unknown as AssistantMessage;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Minimal context; the registry is only touched by the default transport. */
function requestContext(sessionId = "session-1"): ModelRequestContext {
  return {
    modelRegistry: {} as ModelRequestContext["modelRegistry"],
    sessionManager: { getSessionId: () => sessionId } as ModelRequestContext["sessionManager"],
  };
}

test("requiresOpencodeSession detects opencode by provider id and host", () => {
  assert.equal(requiresOpencodeSession({ provider: "opencode", baseUrl: "https://opencode.ai/zen/v1" }), true);
  assert.equal(requiresOpencodeSession(opencodeGoModel), true);
  // A custom provider id still needs the session id when its baseUrl points at opencode.
  assert.equal(requiresOpencodeSession(zenModel), true);
  assert.equal(requiresOpencodeSession(openaiModel), false);
  assert.equal(requiresOpencodeSession({ provider: "openai", baseUrl: "" }), false);
  assert.equal(requiresOpencodeSession({ provider: "openai", baseUrl: "not a url" }), false);
});

test("resolveRequestSessionId isolates codex, follows opencode, and stays empty elsewhere", () => {
  const ctx = requestContext();

  assert.deepEqual(resolveRequestSessionId(ctx, opencodeGoModel), { sessionId: "session-1", isolated: false });

  const codex = resolveRequestSessionId(ctx, codexModel);
  assert.equal(codex.isolated, true);
  assert.match(codex.sessionId ?? "", UUID_V7);
  assert.notEqual(codex.sessionId, "session-1");

  assert.deepEqual(resolveRequestSessionId(ctx, openaiModel), { isolated: false });
  assert.deepEqual(resolveRequestSessionId(requestContext(""), opencodeGoModel), { isolated: false });
});

test("createModelRequester passes the session id only where it is needed", async () => {
  const seen: Array<Record<string, unknown> | undefined> = [];
  const base: ModelRequestCompletion = async (_model, _context, options) => {
    seen.push(options as Record<string, unknown> | undefined);
    return TEST_REPLY;
  };
  const request = createModelRequester(requestContext(), { base });

  await request(opencodeGoModel as unknown as Model<any>, TEST_CONTEXT, { maxTokens: 64 });
  assert.deepEqual(seen[0], { maxTokens: 64, sessionId: "session-1" });

  await request(openaiModel as unknown as Model<any>, TEST_CONTEXT, { maxTokens: 64 });
  assert.deepEqual(seen[1], { maxTokens: 64 });

  await request(openaiModel as unknown as Model<any>, TEST_CONTEXT);
  assert.equal(seen[2], undefined);
});

test("createModelRequester releases the isolated codex session after the request", async () => {
  const cleaned: Array<string | undefined> = [];
  const dispose = registerSessionResourceCleanup((sessionId) => cleaned.push(sessionId));
  try {
    let used: string | undefined;
    const base: ModelRequestCompletion = async (_model, _context, options) => {
      used = (options as { sessionId?: string } | undefined)?.sessionId;
      return TEST_REPLY;
    };
    const request = createModelRequester(requestContext(), { base });

    await request(codexModel as unknown as Model<any>, TEST_CONTEXT);
    assert.match(used ?? "", UUID_V7);
    assert.deepEqual(cleaned, [used]);

    // A failing request still releases the session.
    const failing = createModelRequester(requestContext(), {
      base: async () => { throw new Error("provider down"); },
    });
    await assert.rejects(failing(codexModel as unknown as Model<any>, TEST_CONTEXT), /provider down/);
    assert.equal(cleaned.length, 2);
  } finally {
    dispose();
  }
});

test("the default transport goes through the model registry", async () => {
  const calls: string[] = [];
  const ctx = {
    modelRegistry: {
      streamSimple: (_model: unknown, _context: unknown, options: { maxTokens?: number; sessionId?: string }) => {
        calls.push("streamSimple");
        assert.deepEqual(options, { maxTokens: 32, sessionId: "session-1" });
        return { result: async () => { calls.push("result"); return TEST_REPLY; } };
      },
    },
    sessionManager: { getSessionId: () => "session-1" },
  } as unknown as ModelRequestContext;

  const response = await createModelRequester(ctx)(opencodeGoModel as unknown as Model<any>, TEST_CONTEXT, { maxTokens: 32 });
  assert.equal(response, TEST_REPLY);
  assert.deepEqual(calls, ["streamSimple", "result"]);
});
