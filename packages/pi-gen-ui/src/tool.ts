import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { autoFixSpec, formatSpecIssues, validateSpec } from "@json-render/core";
import type { Spec, StateModel, UIElement } from "@json-render/core";
import { Type } from "typebox";
import { catalogDocPath } from "./agent-dir.ts";
import { piCatalog } from "./pi-catalog.ts";
import { INTERACTIVE_COMPONENTS } from "./components/interactive.ts";
import { StaticPanel, catalogPointer, errorText, openInteractivePanel, progressText } from "./panel.ts";
import type { JsonRenderConfig } from "./config.ts";

/** Tool description: what the spec shape is and which reference to read first. */
const TOOL_DESCRIPTION =
  "把一份 json-render spec 渲染成 Pi 终端面板，直接显示在会话里。spec 是扁平结构：root 指向元素 key，elements 是 key → { type, props, children } 的映射。组件名单、props 签名和示例见组件参考文件（路径见工具说明中的 catalog 路径），写 spec 前先读它。";

/** Prompt snippet shown in the system prompt. */
const TOOL_SNIPPET = "把 json-render JSON spec 渲染成终端面板；写 spec 前先读组件参考文件。";

/** Prompt guidelines that keep the model from inventing components or props. */
const TOOL_GUIDELINES = [
  "调用 render_ui 之前，先用 read 工具读取工具说明里给出的组件参考文件，按其中的组件名、props 签名和规则编写 spec；不要凭记忆编造组件或 props。",
  "spec 必须包含 root 和 elements；每个元素都要有 children 数组（叶子节点写 []），children 里只能填 elements 中已存在的 key。",
  "需要用户选择、输入或确认时，在 spec 里使用 Select/MultiSelect/TextInput/ConfirmInput/Tabs 并把值绑定到 state；工具会打开可交互面板，用户操作后的最终 state 会返回给你。",
];

/** Refusal text when the package is switched off. */
const TOOL_DISABLED = "pi-gen-ui 已禁用；使用 /config:gen-ui enable 启用后重试。";

/** Progress line shown before the first spec snapshot exists. */
const TOOL_GENERATING = "正在生成面板…";

/** Tool parameter schema. The real contract lives in the generated catalog reference. */
const renderUiSchema = Type.Object({
  root: Type.String({
    description: "Key of the root element inside `elements`.",
  }),
  elements: Type.Record(
    Type.String(),
    Type.Object({
      type: Type.String({ description: "Component name from the catalog reference." }),
      props: Type.Optional(Type.Any({ description: "Component props; see the catalog reference." })),
      children: Type.Optional(Type.Array(Type.String(), { description: "Child element keys; [] for leaves." })),
      visible: Type.Optional(Type.Any({ description: "Visibility condition." })),
      repeat: Type.Optional(Type.Any({ description: 'Repeat over a state array: { "statePath": "/items" }.' })),
      on: Type.Optional(Type.Any({ description: "Event bindings, for example on.change." })),
      slots: Type.Optional(Type.Any({ description: "Named slot element keys." })),
      watch: Type.Optional(Type.Any({ description: "Reactive state bindings." })),
    }),
  ),
  state: Type.Optional(Type.Any({ description: "Initial state model; a top-level sibling of root and elements." })),
  interactive: Type.Optional(
    Type.Boolean({
      description:
        "true always opens the keyboard-interactive panel; false never opens it. Omit to open it only when the spec uses an interactive component.",
    }),
  ),
});

/** Structured tool result details. */
export interface RenderUiDetails {
  /** Spec that was rendered, after lossless auto-fixes. */
  spec?: Spec;
  /** Non-fatal simplifications and problems; never empty when something was dropped. */
  warnings: string[];
  /** State after the user interacted with the panel. */
  state?: StateModel;
  /** Whether any `on` binding fired. */
  interacted: boolean;
  /** Set when rendering was refused; the text content repeats this message. */
  error?: string;
  /** Element count in the rendered spec. */
  elementCount: number;
  /** Distinct component types used. */
  componentCount: number;
}

/** Options for the tool factory. */
export interface RenderUiToolOptions {
  /** Read the current configuration on every call. */
  getConfig(): JsonRenderConfig;
}

/** Format zod validation issues into one line per problem. */
function formatZodIssues(error: unknown): string {
  const issues = (error as { issues?: { path?: (string | number)[]; message: string }[] } | undefined)?.issues;
  if (!Array.isArray(issues)) return String(error);
  return issues
    .map((issue) => {
      const path = (issue.path ?? []).join(".");
      return path ? `- ${path}: ${issue.message}` : `- ${issue.message}`;
    })
    .join("\n");
}

/** Whether the spec contains a component that needs keyboard input. */
export function specIsInteractive(spec: Spec): boolean {
  const elements = (spec.elements ?? {}) as Record<string, UIElement>;
  return Object.values(elements).some((element) => INTERACTIVE_COMPONENTS.includes(element?.type ?? ""));
}

/** Build the `render_ui` tool. */
export function createRenderUiTool(options: RenderUiToolOptions): ToolDefinition<typeof renderUiSchema, RenderUiDetails> {
  const catalogPath = catalogDocPath();

  return defineTool({
    name: "render_ui",
    label: "Render UI",
    description: [TOOL_DESCRIPTION, catalogPointer(catalogPath)].join(" "),
    promptSnippet: TOOL_SNIPPET,
    promptGuidelines: TOOL_GUIDELINES,
    parameters: renderUiSchema,

    /** Validate the spec, then render it in the transcript and optionally open the interactive panel. */
    async execute(_toolCallId, params, _signal, _onUpdate, ctx): Promise<{
      content: { type: "text"; text: string }[];
      details: RenderUiDetails;
    }> {
      const config = options.getConfig();
      const warnings: string[] = [];
      const emptyDetails: RenderUiDetails = { warnings, interacted: false, elementCount: 0, componentCount: 0 };

      if (!config.enabled) {
        const text = TOOL_DISABLED;
        return { content: [{ type: "text", text }], details: { ...emptyDetails, error: text } };
      }

      const rawSpec = {
        root: params.root,
        elements: params.elements ?? {},
        ...(params.state === undefined ? {} : { state: params.state }),
      } as unknown as Spec;

      // Relocate misplaced visible/on/repeat fields before validating; this is lossless.
      const fixed = autoFixSpec(rawSpec, { lossy: false });

      const structural = validateSpec(fixed.spec);
      if (!structural.valid) {
        const text = `spec 结构校验未通过：\n${formatSpecIssues(structural.issues)}\n请修正后重新调用。参考：${catalogPath}`;
        return { content: [{ type: "text", text }], details: { ...emptyDetails, error: text, spec: fixed.spec } };
      }

      const propsResult = piCatalog.validate(fixed.spec);
      if (!propsResult.success) {
        const text = `spec 的 props 不符合 catalog：\n${formatZodIssues(propsResult.error)}\n请修正后重新调用。参考：${catalogPath}`;
        return { content: [{ type: "text", text }], details: { ...emptyDetails, error: text, spec: fixed.spec } };
      }

      const spec = (propsResult.data ?? fixed.spec) as Spec;
      const elements = (spec.elements ?? {}) as Record<string, UIElement>;
      const componentTypes = new Set(Object.values(elements).map((element) => element?.type).filter(Boolean));
      const elementCount = Object.keys(elements).length;
      const componentCount = componentTypes.size;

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
        `已渲染 ${elementCount} 个元素（${componentCount} 个组件）。`,
      ];
      if (ctx.mode !== "tui") {
        parts.push(`当前模式不支持终端面板渲染（模式：${ctx.mode}），仅返回 spec 摘要。`);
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
        details: { spec, warnings, state, interacted, elementCount, componentCount },
      };
    },

    /** Show the tool call header with the element count. */
    renderCall(args, theme) {
      const count = Object.keys((args.elements ?? {}) as Record<string, unknown>).length;
      const suffix = count > 0 ? theme.fg("dim", ` ${count} elements`) : "";
      return new Text(`${theme.fg("toolTitle", theme.bold("render_ui"))}${suffix}`, 0, 0);
    },

    /** Render the panel inline, or the refusal reason when the spec was rejected. */
    renderResult(result, { expanded, isPartial }, theme) {
      if (isPartial) return progressText(TOOL_GENERATING, theme);
      if (result.details?.error) return errorText(result.details.error, theme);
      const spec = result.details?.spec;
      if (!spec) return progressText(TOOL_GENERATING, theme);
      return new StaticPanel(spec, { maxLines: options.getConfig().maxResultLines, expanded });
    },
  });
}
