import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Container, Text } from "@earendil-works/pi-tui";
import type { Spec, StateModel } from "@json-render/core";
import { Type } from "typebox";
import { catalogDocPath } from "./agent-dir.ts";
import { composeSpec, resolveComposition, validateCandidates, type CompositionAvailability, type CompositionStepInfo } from "./compose.ts";
import { StaticPanel, catalogPointer, errorText, openInteractivePanel, progressText } from "./panel.ts";
import { specIsInteractive } from "./tool.ts";
import type { JsonRenderConfig } from "./config.ts";

/** Tool description: the division of labour between the caller and the decision model. */
const TOOL_DESCRIPTION =
  "用 TypeSafe 的决策模型（Jev）从你提供的候选元素里挑选并组合出面板，而不是自己手写整棵元素树。你负责提供原子候选（组件名 + 具体 props 值 + 说明）和 state；Jev 只决定包含哪些、顺序和位置，不会发明 props 值、也不会执行 action。默认自动选用可用的凭据：优先 TypeSafe 直连（TYPESAFE_API_KEY），否则用 Vercel AI Gateway（AI_GATEWAY_API_KEY）。这是上游 experimental API，可能随版本变化。";

/** Prompt snippet shown in the system prompt. */
const TOOL_SNIPPET = "让决策模型从候选元素里组合出面板；候选需带具体 props 值与说明。";

/** Prompt guidelines that keep candidates self-describing and make failure cheap. */
const TOOL_GUIDELINES = [
  "调用 compose_ui 时，每个候选元素必须带具体的 props 值、真实的文案和数据，并写清 description（Jev 只能根据 description 判断是否使用）；把值绑定到 state 用 $state 表达式。开放式字符串内容和数据必须由你准备好，Jev 不会填值。",
  "compose_ui 需要可用的凭据（TYPESAFE_API_KEY 或 AI_GATEWAY_API_KEY），可能因缺凭据、网络或 provider 权限失败。失败时不要重试同一调用，直接用 render_ui 自己写 spec。",
];

/** Refusal text when the package is switched off. */
const TOOL_DISABLED = "pi-gen-ui 已禁用；使用 /config:gen-ui enable 启用后重试。";

/** Refusal text when composition is switched off but the package is on. */
const COMPOSE_DISABLED =
  "compose_ui 已在配置中禁用（composition.enabled=false）；用 /config:gen-ui 打开面板改，立即生效，不用重启。也可以直接用 render_ui 手写 spec。";

/** Refusal text when the installed @json-render/core dropped the experimental composer. */
const COMPOSE_UNSUPPORTED_CORE =
  "当前安装的 @json-render/core 不再提供 experimental_composeSpec/experimental_createEvaluator（上游 experimental API 已变更）。请用 render_ui 手写 spec，或把 @json-render/core 固定到可用版本。";

/** Refusal text when no provider key could be resolved. */
function composeMissingKey(provider: string): string {
  return `compose_ui 没有找到可用的 API key（provider 设置为 ${provider}）。默认自动模式会优先用 TYPESAFE_API_KEY 直连 TypeSafe，找不到再用 AI_GATEWAY_API_KEY 走 Vercel AI Gateway。请设置其中一个环境变量并重启 Pi，或在配置里指定 composition.apiKeyEnv；也可以直接用 render_ui 手写 spec。`;
}

/** Stopped-at-budget summary line, shared by the two places that report it. */
const COMPOSE_STOPPED_AT_LIMIT = "组合达到元素或步骤上限后停止，返回的是当前能给出的最好结果。";

/** Progress line shown before the first snapshot arrives. */
const COMPOSE_PROGRESS_IDLE = "正在组合面板…";

/** Progress line shown before the first spec snapshot exists. */
const TOOL_GENERATING = "正在生成面板…";

/** Candidate schema accepted by the composer. */
const candidateSchema = Type.Object({
  id: Type.String({ description: "Unique candidate id, referenced in composition errors and progress." }),
  description: Type.String({
    description: "What this candidate shows and when it is appropriate. The evaluator judges candidates by this text.",
  }),
  element: Type.Object({
    type: Type.String({ description: "Component name from the catalog reference." }),
    props: Type.Optional(Type.Any({ description: "Concrete prop values, including $state bindings to `state`." })),
    on: Type.Optional(Type.Any({ description: "Allowed action bindings for this element." })),
    visible: Type.Optional(Type.Any({ description: "Visibility condition." })),
  }),
  root: Type.Optional(Type.Boolean({ description: "Whether this candidate may become the tree root." })),
  maxUses: Type.Optional(Type.Number({ description: "Maximum times the composer may place this candidate." })),
  resource: Type.Optional(Type.String({ description: "Optional resource grouping label." })),
});

const composeUiSchema = Type.Object({
  prompt: Type.String({ description: "What the user asked for, in natural language." }),
  candidates: Type.Array(candidateSchema, {
    description:
      "Atomic candidate elements with concrete prop values. The composer selects which to include, their order, and their placement; it never invents prop values.",
  }),
  state: Type.Optional(
    Type.Any({ description: "State model written into the spec, and the values $state prop expressions resolve against." }),
  ),
  context: Type.Optional(Type.Any({ description: "Additional app context explicitly shared with the evaluator." })),
  strategy: Type.Optional(
    Type.Union([Type.Literal("batch"), Type.Literal("sequential")], {
      description: "batch (default) selects and lays out in one evaluation; sequential decides one element at a time.",
    }),
  ),
  maxElements: Type.Optional(Type.Number({ description: "Element budget including the root. Default 32." })),
  interactive: Type.Optional(
    Type.Boolean({
      description:
        "true always opens the keyboard-interactive panel; false never opens it. Omit to open it only when the composed spec uses an interactive component.",
    }),
  ),
});

/** Structured tool result details. */
export interface ComposeUiDetails {
  /** Latest spec snapshot; during streaming this is the tree so far. */
  spec?: Spec;
  /** Warnings and simplifications, reported rather than dropped. */
  warnings: string[];
  /** Composer progress label, for the streaming header. */
  progress?: string;
  /** State after the user interacted with the panel. */
  state?: StateModel;
  /** Whether any control consumed input. */
  interacted: boolean;
  /** Set when composition was refused or failed. */
  error?: string;
  /** Why the composer stopped. */
  stopReason?: "finish" | "limit" | "unavailable";
  /** Number of composition steps applied. */
  steps: number;
  /** Total elapsed milliseconds reported by the composer. */
  elapsedMs: number;
  /** Input tokens reported by the gateway, when available. */
  inputTokens: number | null;
}

/** Options for the tool factory. */
export interface ComposeUiToolOptions {
  /** Read the current configuration on every call. */
  getConfig(): JsonRenderConfig;
  /** Whether composition is usable right now. */
  getAvailability(): CompositionAvailability;
}

/** One-line progress description for the streaming header. */
function progressLabel(step: CompositionStepInfo, elapsedMs: number): string {
  const target = step.elementId ? `，加入 ${step.elementId}` : "";
  return `组合中：第 ${step.index} 步${target}（${elapsedMs}ms）`;
}

/** Build the `compose_ui` tool, which delegates layout selection to a decision model. */
export function createComposeUiTool(
  options: ComposeUiToolOptions,
): ToolDefinition<typeof composeUiSchema, ComposeUiDetails> {
  const catalogPath = catalogDocPath();

  return defineTool({
    name: "compose_ui",
    label: "Compose UI",
    description: [TOOL_DESCRIPTION, catalogPointer(catalogPath)].join(" "),
    promptSnippet: TOOL_SNIPPET,
    promptGuidelines: TOOL_GUIDELINES,
    parameters: composeUiSchema,

    /** Compose a spec through the decision model and stream each snapshot into the transcript. */
    async execute(_toolCallId, params, signal, onUpdate, ctx): Promise<{
      content: { type: "text"; text: string }[];
      details: ComposeUiDetails;
    }> {
      const config = options.getConfig();
      const warnings: string[] = [];
      const base: ComposeUiDetails = { warnings, interacted: false, steps: 0, elapsedMs: 0, inputTokens: null };

      // The master switch stops both tools. render_ui refuses in the same place, so disabling
      // the package never leaves compose_ui running against a paid provider.
      if (!config.enabled) {
        const text = TOOL_DISABLED;
        return { content: [{ type: "text", text }], details: { ...base, error: text } };
      }

      const availability = options.getAvailability();
      if (!availability.available) {
        const text =
          availability.reason === "disabled"
            ? COMPOSE_DISABLED
            : availability.reason === "unsupportedCore"
              ? COMPOSE_UNSUPPORTED_CORE
              : composeMissingKey(config.composition.provider);
        return { content: [{ type: "text", text }], details: { ...base, error: text } };
      }

      const candidateIssues = validateCandidates(params.candidates ?? []);
      if (candidateIssues.length > 0) {
        const text = `候选元素不合法：\n${candidateIssues.map((issue) => `- ${issue}`).join("\n")}\n修正后重新调用；也可以直接用 render_ui。参考：${catalogPath}`;
        return { content: [{ type: "text", text }], details: { ...base, error: text } };
      }

      // Resolve the transport again per call so a key added or rotated after
      // startup is picked up, and so the resolved provider is what actually runs.
      const resolved = resolveComposition({ config });
      if (!resolved) {
        const text = composeMissingKey(config.composition.provider);
        return { content: [{ type: "text", text }], details: { ...base, error: text } };
      }

      let spec: Spec | null = null;
      let progress: string | undefined;
      let stopReason: ComposeUiDetails["stopReason"];
      let steps = 0;
      let elapsedMs = 0;
      let inputTokens: number | null = null;

      try {
        for await (const event of composeSpec({
          prompt: params.prompt,
          candidates: params.candidates ?? [],
          apiKey: resolved.apiKey,
          model: resolved.model,
          provider: resolved.provider,
          timeoutMs: config.composition.timeoutMs,
          ...(resolved.endpoint === undefined ? {} : { endpoint: resolved.endpoint }),
          ...(params.state === undefined ? {} : { initialState: params.state }),
          ...(params.context === undefined ? {} : { context: params.context }),
          ...(params.strategy === undefined ? {} : { strategy: params.strategy }),
          ...(params.maxElements === undefined ? {} : { maxElements: params.maxElements }),
          signal,
        })) {
          if (event.type === "step") {
            spec = event.spec;
            steps = event.step.index;
            progress = progressLabel(event.step, event.step.elapsedMs);
            // Stream the tree so far into the tool row: this is the progressive
            // rendering the composition model is built for.
            onUpdate?.({
              content: [{ type: "text", text: progress }],
              details: { ...base, spec, progress, steps, elapsedMs: event.step.elapsedMs, inputTokens },
            });
            continue;
          }
          spec = event.spec;
          steps = event.steps;
          elapsedMs = event.elapsedMs;
          inputTokens = event.inputTokens;
          stopReason = event.stopReason;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const text = `组合失败：${message}\n不要重试同一调用，改用 render_ui 自己写 spec。参考：${catalogPath}`;
        return { content: [{ type: "text", text }], details: { ...base, spec: spec ?? undefined, error: text } };
      }

      if (!spec) {
        const text =
          stopReason === "limit"
            ? COMPOSE_STOPPED_AT_LIMIT
            : `组合未能产出可用的树（evaluator 不可用或没有满足条件的候选）。请调整候选或改用 render_ui。参考：${catalogPath}`;
        return {
          content: [{ type: "text", text }],
          details: { ...base, error: text, stopReason, steps, elapsedMs, inputTokens },
        };
      }

      const interactive = params.interactive ?? specIsInteractive(spec);
      const openPanel =
        ctx.mode === "tui" &&
        (params.interactive === true ||
          (config.interactiveView === "always" && params.interactive !== false) ||
          (config.interactiveView === "auto" && interactive));

      let state: StateModel | undefined;
      let interacted = false;
      if (openPanel) {
        const outcome = await openInteractivePanel({ ctx, spec, warnings });
        if (outcome) {
          state = outcome.state;
          interacted = outcome.interacted;
        }
      }

      const parts: string[] = [
        `组合完成：${Object.keys((spec.elements ?? {}) as Record<string, unknown>).length} 个元素，${steps} 步，${elapsedMs}ms。`,
      ];
      if (stopReason === "limit") {
        parts.push(COMPOSE_STOPPED_AT_LIMIT);
      }
      if (interacted && state) parts.push(`用户已操作交互面板，最终 state：${JSON.stringify(state)}`);
      if (warnings.length > 0) {
        parts.push(
          `${warnings.length} 项简化或问题（未静默忽略）：\n` +
            warnings.map((warning) => `- ${warning}`).join("\n"),
        );
      }

      return {
        content: [{ type: "text", text: parts.join("\n\n") }],
        details: { spec, warnings, progress, state, interacted, stopReason, steps, elapsedMs, inputTokens },
      };
    },

    /** Show the tool call header with the candidate count. */
    renderCall(args, theme) {
      const count = Array.isArray(args.candidates) ? args.candidates.length : 0;
      const suffix = count > 0 ? theme.fg("dim", ` ${count} candidates`) : "";
      return new Text(`${theme.fg("toolTitle", theme.bold("compose_ui"))}${suffix}`, 0, 0);
    },

    /** Render the latest spec snapshot while composing, then the finished panel. */
    renderResult(result, { expanded, isPartial }, theme) {
      if (result.details?.error) return errorText(result.details.error, theme);
      const spec = result.details?.spec;
      const maxLines = options.getConfig().maxResultLines;
      if (isPartial) {
        if (!spec) return progressText(result.details?.progress ?? COMPOSE_PROGRESS_IDLE, theme);
        const container = new Container();
        container.addChild(progressText(result.details.progress ?? COMPOSE_PROGRESS_IDLE, theme));
        container.addChild(new StaticPanel(spec, { maxLines, expanded }));
        return container;
      }
      if (!spec) return progressText(TOOL_GENERATING, theme);
      return new StaticPanel(spec, { maxLines, expanded });
    },
  });
}
