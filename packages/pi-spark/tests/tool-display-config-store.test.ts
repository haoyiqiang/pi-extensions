import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { clearConfigCache, loadConfigForCwd } from "../src/config/index.ts";
import { sparkConfigPath } from "../src/config/store.ts";
import { normalizeToolDisplayConfig } from "../src/features/tool-display/config.ts";
import { DEFAULT_TOOL_DISPLAY_CONFIG } from "../src/features/tool-display/types.ts";

function withTempDir(name: string, run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), name));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function withAgentDir(run: (agentDir: string) => void): void {
  const previous = process.env.PI_CODING_AGENT_DIR;
  withTempDir("pi-tool-display-agent-", (agentDir) => {
    process.env.PI_CODING_AGENT_DIR = agentDir;
    try {
      run(agentDir);
    } finally {
      if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = previous;
      clearConfigCache();
    }
  });
}

test("config normalization clamps invalid values and migrates legacy read override", () => {
  const config = normalizeToolDisplayConfig({
    registerReadToolOverride: false,
    registerToolOverrides: { bash: false },
    readOutputMode: "invalid",
    searchOutputMode: "count",
    mcpOutputMode: "preview",
    previewLines: 999,
    expandedPreviewMaxLines: -1,
    bashCollapsedLines: 999,
    diffViewMode: "stacked",
    diffSplitMinWidth: 1,
    diffCollapsedLines: 999,
    diffWordWrap: false,
  });

  assert.equal(config.registerToolOverrides.read, false);
  assert.equal(config.registerToolOverrides.grep, true);
  assert.equal(config.registerToolOverrides.bash, false);
  assert.equal(config.readOutputMode, DEFAULT_TOOL_DISPLAY_CONFIG.readOutputMode);
  assert.equal(config.searchOutputMode, "count");
  assert.equal(config.mcpOutputMode, "preview");
  assert.equal(config.previewLines, 80);
  assert.equal(config.expandedPreviewMaxLines, 0);
  assert.equal(config.bashCollapsedLines, 80);
  assert.equal(config.diffViewMode, "unified");
  assert.equal(config.diffSplitMinWidth, 70);
  assert.equal(config.diffCollapsedLines, 240);
  assert.equal(config.diffWordWrap, false);
});

test("spark config loads toolDisplay and lets the project file override the global one", () => {
  withAgentDir((agentDir) => {
    const globalPath = sparkConfigPath(agentDir);
    mkdirSync(join(globalPath, ".."), { recursive: true });
    writeFileSync(globalPath, JSON.stringify({ toolDisplay: { previewLines: 12 } }), "utf8");

    withTempDir("pi-tool-display-project-", (cwd) => {
      const projectPath = join(cwd, ".pi", "extensions", "pi-spark", "config.json");
      mkdirSync(join(projectPath, ".."), { recursive: true });
      writeFileSync(projectPath, JSON.stringify({ toolDisplay: { readOutputMode: "preview" } }), "utf8");
      clearConfigCache();

      const config = loadConfigForCwd(cwd).toolDisplay;
      assert.ok(config !== false);
      assert.equal(config.previewLines, 12);
      assert.equal(config.readOutputMode, "preview");
    });
  });
});

test("legacy pi-tool-display config is read only when spark.json omits toolDisplay", () => {
  withAgentDir((agentDir) => {
    const legacyPath = join(agentDir, "extensions", "pi-tool-display", "config.json");
    mkdirSync(join(legacyPath, ".."), { recursive: true });
    writeFileSync(legacyPath, JSON.stringify({ readOutputMode: "summary", bashOutputMode: "preview" }), "utf8");

    withTempDir("pi-tool-display-legacy-", (cwd) => {
      clearConfigCache();
      const legacy = loadConfigForCwd(cwd).toolDisplay;
      assert.ok(legacy !== false);
      assert.equal(legacy.readOutputMode, "summary");
      assert.equal(legacy.bashOutputMode, "preview");

      const globalPath = sparkConfigPath(agentDir);
      mkdirSync(join(globalPath, ".."), { recursive: true });
      writeFileSync(globalPath, JSON.stringify({ toolDisplay: { readOutputMode: "hidden" } }), "utf8");
      clearConfigCache();

      const explicit = loadConfigForCwd(cwd).toolDisplay;
      assert.ok(explicit !== false);
      assert.equal(explicit.readOutputMode, "hidden");
      assert.equal(explicit.bashOutputMode, DEFAULT_TOOL_DISPLAY_CONFIG.bashOutputMode);
    });
  });
});
