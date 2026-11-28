/**
 * Adapter helper for extensions that want pi-tool-display rendering without
 * depending on load order.
 *
 * The spark feature installs the renderer API on globalThis. If a tool is
 * registered before Spark loads, this helper queues the decoration and Spark
 * drains the queue during registration.
 *
 * Ported from pi-tool-display (https://github.com/MasuRii/pi-tool-display).
 * Copyright (c) 2026 MasuRii, MIT License.
 */

export type RuntimeToolDefinition = Record<string, unknown>;

export interface ToolDisplayAdapter {
  kind?: "read" | "edit" | "mcp" | "generic";
  overrideExistingRenderers?: boolean;
}

export interface ToolDisplayApi {
  version: 1;
  decorateTool<T extends RuntimeToolDefinition>(
    tool: T,
    adapter?: ToolDisplayAdapter | Record<string, unknown>,
  ): T;
}

export interface DecorateToolForDisplayOptions {
  suppressDecorateErrors?: boolean;
}

interface PendingToolDisplayDecoration {
  tool: RuntimeToolDefinition;
  adapter?: ToolDisplayAdapter;
}

const TOOL_DISPLAY_API_KEY = Symbol.for("pi-tool-display.api.v1");
const TOOL_DISPLAY_PENDING_DECORATIONS_KEY = Symbol.for("pi-tool-display.pendingDecorations.v1");

type GlobalWithToolDisplay = typeof globalThis & {
  [TOOL_DISPLAY_API_KEY]?: ToolDisplayApi;
  [TOOL_DISPLAY_PENDING_DECORATIONS_KEY]?: PendingToolDisplayDecoration[];
};

export function getToolDisplayApi(): ToolDisplayApi | undefined {
  const api = (globalThis as GlobalWithToolDisplay)[TOOL_DISPLAY_API_KEY];
  if (api?.version !== 1 || typeof api.decorateTool !== "function") {
    return undefined;
  }

  return api;
}

export function queueToolDisplayDecoration(tool: RuntimeToolDefinition, adapter?: ToolDisplayAdapter): void {
  const global = globalThis as GlobalWithToolDisplay;
  const existing = global[TOOL_DISPLAY_PENDING_DECORATIONS_KEY];
  const queue = Array.isArray(existing) ? existing : [];
  queue.push({ tool, adapter });
  global[TOOL_DISPLAY_PENDING_DECORATIONS_KEY] = queue;
}

export function decorateToolForDisplay<T extends object>(
  tool: T,
  adapter?: ToolDisplayAdapter | Record<string, unknown>,
  options: DecorateToolForDisplayOptions = {},
): T {
  const api = getToolDisplayApi();
  if (!api) {
    queueToolDisplayDecoration(tool as RuntimeToolDefinition, adapter);
    return tool;
  }

  try {
    return api.decorateTool(tool as RuntimeToolDefinition, adapter) as T;
  } catch (error) {
    if (options.suppressDecorateErrors) {
      return tool;
    }

    throw error;
  }
}

export function decorateMcpToolForDisplay<T extends object>(tool: T): T {
  return decorateToolForDisplay(tool, { kind: "mcp", overrideExistingRenderers: true });
}
