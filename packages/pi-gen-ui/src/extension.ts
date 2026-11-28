import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { catalogDocPath, configPath } from "./agent-dir.ts";
import {
	COMPOSITION_PROVIDERS,
	DEFAULT_CONFIG,
	loadConfig,
	saveConfig,
	withComposition,
	type CompositionProvider,
	type JsonRenderConfig,
} from "./config.ts";
import { renderCatalogDoc } from "./catalog-doc.ts";
import {
	compositionAvailability,
	coreSupportsComposition,
	resolveComposition,
	type CompositionAvailability,
} from "./compose.ts";
import { createComposeUiTool } from "./compose-tool.ts";
import { openConfigPanel } from "./config-panel.ts";
import { createRenderUiTool } from "./tool.ts";

/** Short source tag prefixed to this package's notices. */
const NOTICE_TAG = "[gen-ui]";

/** Boolean states as they appear in notices. */
const ON_OFF = { true: "开", false: "关" } as const;

/** Label for the transport's built-in evaluation model. */
const CHANNEL_DEFAULT_LABEL = "按通道默认";

/** Usage line for a bare or malformed command. */
const COMMAND_USAGE =
  "用法：/config:gen-ui 打开配置面板；也可带参数 enable|disable|status|reset|provider <auto|typesafe|gateway>|model <id>|composition <on|off>|catalog";

/** Command description shown in the command list. */
const COMMAND_DESCRIPTION = "打开 pi-gen-ui 配置面板；带参数时按参数改单项配置，并输出组件参考文件路径";

/** Why composition is unavailable, for the session-start warning. */
const COMPOSITION_BLOCKED = {
  unsupportedCore:
    "当前安装的 @json-render/core 不再提供 experimental_composeSpec/experimental_createEvaluator（上游 experimental API 已变更）。请用 render_ui 手写 spec，或把 @json-render/core 固定到可用版本。",
  missingKey:
    "compose_ui 没有找到可用的 API key。默认自动模式会优先用 TYPESAFE_API_KEY 直连 TypeSafe，找不到再用 AI_GATEWAY_API_KEY 走 Vercel AI Gateway。请设置其中一个环境变量并重启 Pi，或在配置里指定 composition.apiKeyEnv；也可以直接用 render_ui 手写 spec。",
} as const;

/** Primary command name plus its short alias. */
const COMMAND_NAMES = ["config:gen-ui", "gen-ui"] as const;

/** Actions the command accepts; a bare command opens the panel instead. */
const COMMAND_ACTIONS = [
	"enable",
	"disable",
	"status",
	"reset",
	"provider",
	"model",
	"composition",
	"catalog",
] as const;
type CommandAction = (typeof COMMAND_ACTIONS)[number];

/** Argument completions offered after `/config:gen-ui `. */
const COMMAND_ARGUMENTS: readonly string[] = [
	"enable",
	"disable",
	"status",
	"reset",
	"catalog",
	"composition on",
	"composition off",
	"model default",
	...COMPOSITION_PROVIDERS.map((provider) => `provider ${provider}`),
];

/** Values the `composition` argument accepts for each state. */
const COMPOSITION_ON_VALUES: readonly string[] = ["on", "true", "enable", "enabled"];
const COMPOSITION_OFF_VALUES: readonly string[] = ["off", "false", "disable", "disabled"];

/** Model argument value that restores the channel default. */
const MODEL_DEFAULT_VALUE = "default";

/** Send a notice tagged with this package's name. */
function notify(
  ctx: ExtensionContext | ExtensionCommandContext,
  message: string,
  level: "info" | "warning" | "error",
): void {
  ctx.ui.notify(`${NOTICE_TAG} ${message}`, level);
}

/** Write the generated component reference next to the configuration file. */
function writeCatalogReference(): string {
  const path = catalogDocPath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, renderCatalogDoc(), "utf8");
  return path;
}

/** Human-readable composition state for the status notice. */
function compositionState(availability: CompositionAvailability, config: JsonRenderConfig): string {
  if (!availability.available) return availability.reason ?? "unavailable";
  const resolved = resolveComposition({ config });
  return resolved ? `${resolved.provider} (${resolved.keyEnv}, ${resolved.model})` : "available";
}

/** Error text for notices, so a thrown non-Error still reports something usable. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Register the render_ui tool, the optional compose_ui tool, and the configuration command.
 *
 * Whether the installed `@json-render/core` still exports the experimental composer is the one
 * gate that cannot change while the session runs, so it alone decides registration. Every other
 * gate (master switch, composition switch, transport and key) is evaluated per call, which is
 * what lets the configuration panel and the command take effect immediately without a reload.
 */
export default async function jsonRenderExtension(pi: ExtensionAPI): Promise<void> {
  let configError: unknown;
  let config: JsonRenderConfig = { ...DEFAULT_CONFIG, composition: { ...DEFAULT_CONFIG.composition } };
  try {
    config = loadConfig();
  } catch (error) {
    configError = error;
  }

  const coreSupports = await coreSupportsComposition();
  /** Current composition availability under the live configuration. */
  const availability = (): CompositionAvailability =>
    compositionAvailability({ config, coreSupportsComposition: coreSupports });

  pi.registerTool(createRenderUiTool({ getConfig: () => config }));
  if (coreSupports) {
    pi.registerTool(createComposeUiTool({ getConfig: () => config, getAvailability: availability }));
  }

  pi.on("session_start", (_event, ctx) => {
    if (configError !== undefined) {
      notify(
        ctx,
        `pi-gen-ui 配置读取失败：${configPath()}（${errorText(configError)}）。当前使用默认配置。`,
        "warning",
      );
      configError = undefined;
    }

    // Only speak up when the user asked for composition and something blocks it;
    // an explicitly disabled composer needs no session-start noise.
    const current = availability();
    if (!current.available && current.reason !== "disabled" && current.reason !== undefined) {
      notify(ctx, COMPOSITION_BLOCKED[current.reason], "warning");
    }

    try {
      writeCatalogReference();
    } catch (error) {
      notify(
        ctx,
        `生成组件参考文件失败：${catalogDocPath()}（${errorText(error)}）`,
        "warning",
      );
    }
  });

  /** Report the effective configuration, including the generated catalog path. */
  function reportStatus(ctx: ExtensionCommandContext): void {
    notify(
      ctx,
      `pi-gen-ui：${ON_OFF[String(config.enabled) as "true" | "false"]}；` +
        `结果最多显示 ${config.maxResultLines} 行；` +
        `交互面板 ${config.interactiveView}；` +
        `组合 ${compositionState(availability(), config)}；` +
        `组件参考：${catalogDocPath()}`,
      "info",
    );
  }

  /** Persist a configuration change and report a write failure. */
  function applyConfig(ctx: ExtensionCommandContext, next: JsonRenderConfig): void {
    config = next;
    try {
      saveConfig(next);
    } catch (error) {
      notify(
        ctx,
        `pi-gen-ui 配置保存失败：${configPath()}（${errorText(error)}）。`,
        "error",
      );
    }
  }

  /** Open the TUI panel bound to the live configuration and the available models. */
  async function openPanel(ctx: ExtensionCommandContext): Promise<void> {
    await openConfigPanel(ctx, {
      getConfig: () => config,
      getModels: () => ctx.modelRegistry.getAvailable(),
      onChange: (next) => applyConfig(ctx, next),
    });
  }

  /** Change the transport. */
  function setProvider(value: string, ctx: ExtensionCommandContext): void {
    if (!(COMPOSITION_PROVIDERS as readonly string[]).includes(value)) {
      notify(ctx, COMMAND_USAGE, "warning");
      return;
    }
    applyConfig(ctx, withComposition(config, { provider: value as CompositionProvider }));
    notify(ctx, `组合通道已设为 ${value}`, "info");
  }

  /** Change the evaluation model; `default` restores the transport default. */
  function setModel(value: string, ctx: ExtensionCommandContext): void {
    if (!value) {
      notify(ctx, COMMAND_USAGE, "warning");
      return;
    }
    const isDefault = value === MODEL_DEFAULT_VALUE;
    applyConfig(ctx, withComposition(config, { model: isDefault ? "" : value }));
    notify(ctx, `评估模型已设为 ${isDefault ? CHANNEL_DEFAULT_LABEL : value}`, "info");
  }

  /** Turn composition on or off. */
  function setComposition(value: string, ctx: ExtensionCommandContext): void {
    const on = COMPOSITION_ON_VALUES.includes(value);
    const off = COMPOSITION_OFF_VALUES.includes(value);
    if (!on && !off) {
      notify(ctx, COMMAND_USAGE, "warning");
      return;
    }
    applyConfig(ctx, withComposition(config, { enabled: on }));
    notify(ctx, `组合（compose_ui）：${ON_OFF[String(on) as "true" | "false"]}`, "info");
  }

  /** Rewrite the component reference and report the outcome. */
  function writeCatalog(ctx: ExtensionCommandContext): void {
    try {
      notify(ctx, `组件参考文件已更新：${writeCatalogReference()}`, "info");
    } catch (error) {
      notify(ctx, `生成组件参考文件失败：${catalogDocPath()}（${errorText(error)}）`, "error");
    }
  }

  /** Handle the master switch. */
  function setEnabled(enabled: boolean, ctx: ExtensionCommandContext): void {
    applyConfig(ctx, { ...config, enabled });
    notify(ctx, enabled ? "pi-gen-ui 已启用" : "pi-gen-ui 已禁用；render_ui 与 compose_ui 立即停止工作", "info");
  }

  /** Restore defaults. */
  function resetConfig(ctx: ExtensionCommandContext): void {
    applyConfig(ctx, { ...DEFAULT_CONFIG, composition: { ...DEFAULT_CONFIG.composition } });
    notify(ctx, "pi-gen-ui 配置已恢复默认值", "info");
  }

  /** Open the panel for a bare command, or run one action with its argument. */
  async function handleCommand(rawArgs: string, ctx: ExtensionCommandContext): Promise<void> {
    const trimmed = rawArgs.trim();
    if (!trimmed) {
      await openPanel(ctx);
      return;
    }
    const parts = trimmed.split(/\s+/);
    const action = parts[0] ?? "";
    const rest = parts.slice(1).join(" ").trim();
    if (!(COMMAND_ACTIONS as readonly string[]).includes(action)) {
      notify(ctx, COMMAND_USAGE, "warning");
      return;
    }
    switch (action as CommandAction) {
      case "enable":
        setEnabled(true, ctx);
        return;
      case "disable":
        setEnabled(false, ctx);
        return;
      case "status":
        reportStatus(ctx);
        return;
      case "reset":
        resetConfig(ctx);
        return;
      case "provider":
        setProvider(rest, ctx);
        return;
      case "model":
        setModel(rest, ctx);
        return;
      case "composition":
        setComposition(rest, ctx);
        return;
      case "catalog":
        writeCatalog(ctx);
        return;
    }
  }

  for (const name of COMMAND_NAMES) {
    pi.registerCommand(name, {
      description: COMMAND_DESCRIPTION,
      getArgumentCompletions: () => COMMAND_ARGUMENTS.map((value) => ({ value, label: value })),
      handler: handleCommand,
    });
  }
}
