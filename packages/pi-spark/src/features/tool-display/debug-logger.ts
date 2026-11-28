import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

/** Opt-in debug logging; read once so render paths never hit the environment. */
const DEBUG_ENV = "PI_TOOL_DISPLAY_DEBUG";
const DEBUG_ENABLED = process.env[DEBUG_ENV] === "1";
const DEBUG_LOG_FILE = "pi-tool-display-debug.log";

export function debugLogPath(): string {
	return join(getAgentDir(), DEBUG_LOG_FILE);
}

/** Appends a debug line; logging failures must never affect rendering. */
export function logToolDisplayDebug(message: string, error?: unknown): void {
	if (!DEBUG_ENABLED) return;

	try {
		const errorText = error instanceof Error ? `${error.name}: ${error.message}` : error === undefined ? "" : String(error);
		const suffix = errorText ? ` ${errorText}` : "";
		appendFileSync(debugLogPath(), `${new Date().toISOString()} ${message}${suffix}\n`, "utf8");
	} catch {
		// Debug logging is best-effort.
	}
}
