/**
 * Issue a one-off model request the way Pi core does.
 *
 * Extensions cannot reuse the agent loop for side requests (naming, judging,
 * distilling), and calling pi-ai directly loses the registry's auth resolution,
 * provider composition, and configured provider headers. This module keeps the
 * seam small: send the request through `ctx.modelRegistry`, and add the one
 * piece the registry leaves to the caller — the provider session id.
 *
 * - opencode / opencode-go need `x-opencode-session`; the pi-ai opencode provider
 *   adds it whenever `options.sessionId` is set.
 * - `openai-codex-responses` keeps per-session resources, so a side request must
 *   use its own id and release it afterwards instead of reusing the session.
 *
 * The caller decides the transport: by default the Pi model registry, or any
 * completion with the same shape (tests, custom transports).
 */
import { cleanupSessionResources } from "@earendil-works/pi-ai";
import { uuidv7 } from "@earendil-works/pi-agent-core";
import type {
  Api,
  AssistantMessage,
  Context,
  Model,
  ModelsSimpleStreamOptions,
} from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

/** Minimal Pi context: the registry that resolves auth and providers, plus the session id. */
export type ModelRequestContext = Pick<ExtensionContext, "modelRegistry" | "sessionManager">;

/** Completion contract; Pi's registry-backed default and test doubles both implement it. */
export type ModelRequestCompletion<TOptions extends object = ModelsSimpleStreamOptions> = (
  model: Model<Api>,
  context: Context,
  options?: TOptions,
) => Promise<AssistantMessage>;

/** Completion with the provider session id already applied. */
export type ModelRequester<TOptions extends object = ModelsSimpleStreamOptions> = ModelRequestCompletion<TOptions>;

/** Behaviors a caller can override when building a requester. */
export type ModelRequesterOptions<TOptions extends object = ModelsSimpleStreamOptions> = {
  /** Transport that sends the request; defaults to the Pi model registry. */
  base?: ModelRequestCompletion<TOptions>;
};

/** opencode APIs answer 400 MissingSessionID without their routing header. */
const OPENCODE_HOST = "opencode.ai";
const OPENCODE_PROVIDER_IDS = new Set(["opencode", "opencode-go"]);

/** Codex keeps per-session resources, so side requests must not reuse the session. */
const CODEX_RESPONSES_API = "openai-codex-responses";

/** Whether the model belongs to the opencode family that needs a session id. */
export function requiresOpencodeSession(model: Pick<Model<Api>, "provider" | "baseUrl">): boolean {
  if (OPENCODE_PROVIDER_IDS.has(model.provider)) return true;
  if (!model.baseUrl) return false;
  try {
    return new URL(model.baseUrl).hostname === OPENCODE_HOST;
  } catch {
    return false;
  }
}

/**
 * Session id a side request should carry.
 *
 * Only opencode uses the session id for routing, and only codex must not share
 * the conversation's id. Other providers get none, so they keep their default
 * behavior (no OpenRouter session affinity, no cache routing changes).
 */
export function resolveRequestSessionId(
  ctx: ModelRequestContext,
  model: Pick<Model<Api>, "api" | "provider" | "baseUrl">,
): { sessionId?: string; isolated: boolean } {
  if (model.api === CODEX_RESPONSES_API) return { sessionId: uuidv7(), isolated: true };
  if (requiresOpencodeSession(model)) {
    const sessionId = ctx.sessionManager.getSessionId();
    return sessionId ? { sessionId, isolated: false } : { isolated: false };
  }
  return { isolated: false };
}

/** Default transport: the registry resolves auth, providers, and baseUrl. */
function registryCompletion<TOptions extends object>(
  ctx: ModelRequestContext,
): ModelRequestCompletion<TOptions> {
  return (model, context, options) =>
    ctx.modelRegistry
      .streamSimple(model, context, options as ModelsSimpleStreamOptions | undefined)
      .result();
}

/**
 * Build a requester that applies the session id before sending.
 *
 * Callers pass model, context and request options exactly as for the transport;
 * the requester only adds the session id and releases isolated codex resources.
 */
export function createModelRequester<TOptions extends object = ModelsSimpleStreamOptions>(
  ctx: ModelRequestContext,
  options: ModelRequesterOptions<TOptions> = {},
): ModelRequester<TOptions> {
  const base = options.base ?? registryCompletion<TOptions>(ctx);
  return async (model, context, requestOptions) => {
    const session = resolveRequestSessionId(ctx, model);
    const withSession = session.sessionId === undefined
      ? requestOptions
      : { ...requestOptions, sessionId: session.sessionId } as TOptions;
    try {
      return await base(model, context, withSession);
    } finally {
      if (session.isolated && session.sessionId) cleanupSessionResources(session.sessionId);
    }
  };
}
