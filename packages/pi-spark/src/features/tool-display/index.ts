import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import {
  applyCapabilityConfigGuards,
  detectToolDisplayCapabilities,
  type ToolDisplayCapabilities,
} from "./capabilities.js";
import { loadConfigForProcess } from "./config-store.js";
import { disposeAll, resetDisposed } from "./disposable.js";
import { registerThinkingLabeling } from "./thinking-label.js";
import { registerToolDisplayOverrides } from "./tool-overrides.js";
import registerNativeUserMessageBox from "./user-message-box-native.js";
import type { ToolDisplayConfig } from "./types.js";

/**
 * Compact OpenCode-style tool rendering, diff previews, thinking labels, and
 * the native user message box.
 *
 * Ported from pi-tool-display (https://github.com/MasuRii/pi-tool-display).
 * Copyright (c) 2026 MasuRii, MIT License. See LICENSE in this directory.
 */
export default function registerToolDisplay(pi: ExtensionAPI): void {
  const initial = loadConfigForProcess();
  if (!initial.config.enabled) {
    return;
  }

  resetDisposed();

  pi.on("session_shutdown", (event: { reason: string }) => {
    if (event.reason === "reload") {
      disposeAll();
    }
  });

  let config: ToolDisplayConfig = initial.config;
  let capabilities: ToolDisplayCapabilities = {
    hasMcpTooling: false,
    hasRtkOptimizer: false,
  };

  const refreshCapabilities = (): void => {
    capabilities = detectToolDisplayCapabilities(pi, process.cwd());
  };

  const getConfig = (): ToolDisplayConfig => config;
  const getEffectiveConfig = (): ToolDisplayConfig =>
    applyCapabilityConfigGuards(config, capabilities);

  registerToolDisplayOverrides(pi, getEffectiveConfig);
  registerNativeUserMessageBox(pi, getConfig);
  registerThinkingLabeling(pi);

  pi.on("session_start", async () => {
    refreshCapabilities();
  });

  pi.on("before_agent_start", async () => {
    refreshCapabilities();
  });
}
