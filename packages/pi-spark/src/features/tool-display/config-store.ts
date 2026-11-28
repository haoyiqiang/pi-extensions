import { loadConfigForCwd } from "../../config/index.js";
import { projectOverridesFeature, projectSparkConfigPath, sparkConfigPath } from "../../config/store.js";
import { normalizeToolDisplayConfig } from "./config.js";
import {
	DEFAULT_TOOL_DISPLAY_CONFIG,
	type ConfigLoadResult,
	type ToolDisplayConfig,
} from "./types.js";

/** New tool-display settings live under toolDisplay in spark config. */
export function getToolDisplayConfigPath(cwd = process.cwd()): string {
	return projectOverridesFeature(cwd, "toolDisplay")
		? projectSparkConfigPath(cwd)
		: sparkConfigPath();
}

function toLoadResult(value: ToolDisplayConfig | false): ConfigLoadResult {
	if (value === false) {
		return { config: { ...DEFAULT_TOOL_DISPLAY_CONFIG, enabled: false } };
	}
	return { config: normalizeToolDisplayConfig(value) };
}

/**
 * Loads tool-display config before a session exists.
 *
 * Tool ownership must be decided while Pi loads extensions, so this variant reads
 * spark config from the process cwd without requiring an ExtensionContext.
 */
export function loadConfigForProcess(): ConfigLoadResult {
	return toLoadResult(loadConfigForCwd(process.cwd()).toolDisplay);
}
