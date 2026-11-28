import assert from "node:assert/strict";
import test from "node:test";

import {
  decorateMcpToolForDisplay,
  decorateToolForDisplay,
  getToolDisplayApi,
  queueToolDisplayDecoration,
  type ToolDisplayApi,
} from "../tool-display-api-consumer.ts";

const API_KEY = Symbol.for("pi-tool-display.api.v1");
const PENDING_KEY = Symbol.for("pi-tool-display.pendingDecorations.v1");
const globals = globalThis as unknown as Record<symbol, unknown>;

function resetGlobals(): void {
  delete globals[API_KEY];
  delete globals[PENDING_KEY];
}

function pending(): Array<{ tool: Record<string, unknown>; adapter?: Record<string, unknown> }> {
  return (globals[PENDING_KEY] as Array<{ tool: Record<string, unknown>; adapter?: Record<string, unknown> }> | undefined) ?? [];
}

function runIsolated(run: () => void): void {
  resetGlobals();
  try {
    run();
  } finally {
    resetGlobals();
  }
}

test("getToolDisplayApi rejects missing or incompatible APIs", () => {
  runIsolated(() => {
    assert.equal(getToolDisplayApi(), undefined);
    globals[API_KEY] = { version: 2, decorateTool: () => {} };
    assert.equal(getToolDisplayApi(), undefined);
    globals[API_KEY] = { version: 1, decorateTool: "not-a-function" };
    assert.equal(getToolDisplayApi(), undefined);
  });
});

test("decorateToolForDisplay queues decorations until the feature loads", () => {
  runIsolated(() => {
    const tool = { name: "custom" };
    assert.equal(decorateToolForDisplay(tool, { kind: "generic" }), tool);
    assert.deepEqual(pending(), [{ tool, adapter: { kind: "generic" } }]);
  });
});

test("decorateToolForDisplay applies the API immediately when available", () => {
  runIsolated(() => {
    const calls: unknown[] = [];
    const api: ToolDisplayApi = {
      version: 1,
      decorateTool: (tool, adapter) => {
        calls.push(adapter);
        return { ...tool, renderCall: () => {} };
      },
    };
    globals[API_KEY] = api;

    const tool = { name: "custom" };
    const result = decorateToolForDisplay(tool, { kind: "mcp" }) as Record<string, unknown>;
    assert.equal(typeof result.renderCall, "function");
    assert.deepEqual(calls, [{ kind: "mcp" }]);
    assert.deepEqual(pending(), []);
  });
});

test("decorateToolForDisplay can suppress decoration errors", () => {
  runIsolated(() => {
    globals[API_KEY] = {
      version: 1,
      decorateTool: () => {
        throw new Error("bad adapter");
      },
    };

    const tool = { name: "custom" };
    assert.throws(() => decorateToolForDisplay(tool));
    assert.equal(decorateToolForDisplay(tool, undefined, { suppressDecorateErrors: true }), tool);
  });
});

test("decorateMcpToolForDisplay uses the MCP adapter shortcut", () => {
  runIsolated(() => {
    const calls: unknown[] = [];
    globals[API_KEY] = {
      version: 1,
      decorateTool: (tool: Record<string, unknown>, adapter: unknown) => {
        calls.push(adapter);
        return tool;
      },
    };

    const tool = { name: "mcp_remote" };
    assert.equal(decorateMcpToolForDisplay(tool), tool);
    assert.deepEqual(calls, [{ kind: "mcp", overrideExistingRenderers: true }]);
  });
});

test("queueToolDisplayDecoration appends to an existing queue", () => {
  runIsolated(() => {
    const first = { name: "first" };
    const second = { name: "second" };
    queueToolDisplayDecoration(first);
    queueToolDisplayDecoration(second, { kind: "read" });
    assert.deepEqual(pending(), [
      { tool: first, adapter: undefined },
      { tool: second, adapter: { kind: "read" } },
    ]);
  });
});
