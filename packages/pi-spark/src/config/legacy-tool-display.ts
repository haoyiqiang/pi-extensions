import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { normalizeToolDisplayConfig } from "../features/tool-display/config.ts";
import type { ToolDisplayConfig } from "../features/tool-display/types.ts";

const LEGACY_CONFIG = join("extensions", "pi-tool-display", "config.json");

/** Reads the retired standalone tool-display config without modifying it. */
export function readLegacyToolDisplayConfig(
  agentDir = getAgentDir(),
): { value?: ToolDisplayConfig; error?: string } {
  const path = join(agentDir, LEGACY_CONFIG);
  try {
    return { value: normalizeToolDisplayConfig(JSON.parse(readFileSync(path, "utf8"))) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    return { error: `${path}: ${error instanceof Error ? error.message : String(error)}` };
  }
}
