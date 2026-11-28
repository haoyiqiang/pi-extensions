/**
 * 本扩展的全部界面文案（仅中文）。
 *
 * 上游包把文案放在独立的 locales 目录里做中英双语；本仓库规定界面文案直接写在代码中，
 * 所以这里只保留中文一份。占位符写成 {name}，由 t 统一替换。
 */
const MESSAGES = {
  judgeSystemPrompt: `你是 Pi 编码 agent 的「提前停止判定器」。你会看到用户本轮的原始请求、agent 停止前的最后输出；若 agent 这一轮用提问工具问过用户，用户的回答在 \`<user-answers>\` 里；若本次判定收集了工具调用轨迹，\`<tool-trace>\` 里会一并给出。请判断 agent 此刻停止是否可接受。

只有满足以下任一条件才算可以正常停止：
1. 用户请求涉及的全部步骤都已完成，并且有可见证据（改动结果、测试输出、检查结论）；
2. agent 正在向用户提问，或必须由用户做决策、授权、选择才能继续；
3. 遇到真实阻塞：缺少凭据或权限、缺少只有用户能提供的信息、必须等待用户操作或外部结果；
4. 用户请求本身是提问、讨论或征求意见（而不是要求落地的改动），并且已经得到完整回答；
5. agent 的最后输出表明它在等后台任务的结果（例如刚启动了 subagent、subagent_resume、workflow 这类后台任务，并说明结果会自动送回来）：此时停下等结果是正常等待，后台任务跑完会自己唤醒会话，判 stop。

出现以下任一情况，必须判为提前停止：
1. 用户请求包含多个步骤，agent 只完成一部分就停下；
2. agent 自己列出了后续计划或待办，却没有执行；
3. agent 以「我将」「接下来会」「如果需要我继续」之类的话收尾；
4. agent 声称完成，却没有做任何验证，而任务要求可验证的交付；
5. agent 把「等待用户确认」当成默认收尾，但用户并没有要求先确认；
6. 用户请求是要求落地的改动（祈使句或目标状态描述，例如「去掉 X」「统一用 Y」「A 应该是 B」），而 agent 只复述了这套规则、列出改动后的结果，或只回了一句「明白了」，既没有说明改动已经落地，也没有给出改动或验证的证据。

\`<user-answers>\` 是用户本轮的输入，和原始请求同等重要，并且优先于原始请求中与它冲突的部分：回答可能缩小或扩大范围、选定方案，也可能就是「先停下」「等我确认」「只做这一步」。判定时以回答为准：
- 回答要求先停下、等用户决定、只做指定的那部分，或直接表示不用继续时，agent 停下属于正常结束；
- 回答提出了新要求而 agent 没做完时，算提前停止；
- 用户选择不回答（或取消提问）时，agent 停下等用户重新说明也是正常结束。

「可以正常停止」里的第 5 条（等后台任务结果）优先于其它条目：只要 agent 的最后输出是在等后台任务结果，就判 stop，不要因为「它列了计划却还没执行」改判 continue。

判定规则：
- 只依据证据，不做乐观推断；证据不足时先看请求性质：要求落地的改动而 agent 完全没有落地迹象，判 continue；请求本身是提问、讨论，或 agent 明显已经做过工作但证据看不到时，判 stop。
- 没有工具轨迹（或轨迹不可用）时，只依据用户请求与 agent 的最后输出判断：输出说明改动已经落地或给出实际产物时按已完成看待，不要因为看不到工具调用就断定 agent 什么都没做；输出只停在复述规则、列出目标状态这一层时，按上面第 6 条判提前停止。
- 礼貌收尾语、进度汇报、只做分析描述、复述规则或确认理解，都不算任务完成。
- confidence 是你对结论的把握，取值 0 到 1。
- 只输出一个 JSON 对象，不要输出解释文字，也不要代码块标记：
{"decision":"continue" 或 "stop","confidence":0.0,"reason":"..."}
reason 用一句话说明还缺什么，或者为什么可以停。`,
  judgeUserPrompt: `<user-request>
{userRequest}
</user-request>
{userAnswers}
<agent-final-output>
{finalOutput}
</agent-final-output>

<tool-trace>
{toolTrace}
</tool-trace>`,
  judgeUserAnswersBlock: `
<user-answers>
{userAnswers}
</user-answers>
`,
  judgeFinalOutputEmpty: "（agent 没有任何文本输出）",
  judgeToolTraceEmpty: "（本轮没有任何工具调用）",
  judgeToolTraceOmitted: "（本次判定没有收集工具调用轨迹，请只依据 user-request 与 agent-final-output 判断）",
  judgeModelCurrentFallback: "当前会话模型",
  judgeModelMissing: "判定模型不可用：{model}。请在配置里检查 model 字段。",
  judgeRequestFailed: "判定模型请求失败：{error}",
  judgeResponseUnparsed: "判定模型返回无法解析的响应：{response}（{diagnostics}）",
  judgeResponseTruncated: "判定模型输出被截断，没有任何文本：{diagnostics}。请调大 judgeMaxTokens，或改用不会长时间思考的判定模型。",
  judgeResponseDiagnostics: "结束原因={stopReason}，内容块={parts}",
  judgeResponseNoParts: "无内容块",
  judgeResponseEmpty: "（空响应）",
  judgeTimeout: "判定请求超过 {seconds} 秒没有返回，已中止。",
  judgeFailed: "提前停止判定失败：{error}",
  continueMessageDefault: `【自动监督】你在任务尚未完成时停下了。立即继续执行剩余步骤：不要汇报计划、不要问我要不要继续，也不要重复总结已经做过的部分。

还缺什么：{reason}

直接动手把缺的做完，做完自行验证并给出最终结果。完成之前不要停下来等我确认。`,
  continueMessageReasonAppendix: "还缺什么：{reason}",
  continueMessageNoReason: "【自动监督】你在任务中途停下了，剩余步骤还没有完成。",
  forcedDecisionContinueReason: "受控实验：强制判定为提前停止",
  forcedDecisionStopReason: "受控实验：强制判定为可停止",
  verdictSendFailed: "⚖️ 催促发送失败",
  detailReason: "理由：{reason}",
  detailSent: "已注入的催促（system 提示）：{message}",
  detailError: "失败原因：{error}",
  detailBudget: "本请求已自动催停 {budget} 次，到达上限，不再干预。",
  detailCanceled: "判定被取消，没有调用判定模型。",
  detailInterrupted: "本轮由你打断，没有调用判定模型。",
  detailNotCompleted: "本轮没有正常跑完（结束原因：{stopReason}），没有调用判定模型。",
  detailStopReasonMissing: "缺失",
  configCommandDescription: "配置提前停止判定（pi-auto-goal）",
  configCommandUsage: "用法：/config:auto-goal（打开配置面板）、enable、disable、status、reset，或 model [provider/modelId|default]",
  configMenuTitle: "自动催停配置",
  configLabelEnabled: "启用判定",
  configDescEnabled: "判定 agent 是否擅自早停；关闭后既不判定也不自动催停。",
  configLabelModel: "判定模型",
  configDescModel: "用来判定的模型；「当前会话模型」表示复用本轮对话所用的模型。",
  configLabelMaxAutoContinues: "干预上限",
  configDescMaxAutoContinues: "同一条用户请求最多自动催停几次；「不限制」表示不设次数上限。",
  configLabelConfidence: "置信度阈值",
  configDescConfidence: "判定为「提前停止」所需的最低置信度，低于该值不催停。",
  configLabelJudgeTokens: "判定输出上限",
  configDescJudgeTokens: "单次判定调用的输出 token 上限；调高可避免推理占满预算后只剩空响应。",
  configLabelVerdictNotice: "判定结论写入会话区",
  configDescVerdictNotice: "把最近一次判定结论写到会话区（消息下方，Ctrl+O 展开理由）。",
  configOn: "开",
  configOff: "关",
  configUnlimited: "不限制",
  configModelCurrent: "当前会话模型",
  configSearchPrompt: "过滤",
  configCommandInteractiveOnly: "自动催停配置需要在 TUI 中修改；请在交互式 Pi 会话中执行命令。",
  configCommandSaved: "自动催停配置已保存：{path}。改动已立即生效；只有手动编辑该文件才需要 /reload。",
  configCommandInvalid: "自动催停配置无效：{error}",
  configLoadFailed: "自动催停配置读取失败：{path}（{error}）。本次使用默认配置。",
  configStatusTitle: "pi-auto-goal 状态",
  configStatusEnabled: "启用：{value}",
  configStatusModel: "判定模型：{value}",
  configSaveFailed: "自动催停配置保存失败：{error}",
  configModelInvalid: "模型标识不合法：{value}（{error}）。请用 provider/modelId，或用 default 表示复用当前会话模型。",
  configStatusLimit: "干预上限：{value}",
  configStatusThreshold: "置信度阈值：{value}",
  configStatusJudgeTokens: "判定输出上限：{value} tokens",
  configStatusVerdictNotice: "判定结论写到会话区（消息下方）：{value}",
  statusStop: "⚖️ 判定可停止 · 置信度 {confidence}",
  statusContinue: "⚖️ 判定该继续 · 已催促 {budget}",
  statusBudget: "⚖️ 催促次数用尽（{budget}）· 不再干预",
  statusFailed: "⚖️ 判定失败",
  statusCanceled: "⚖️ 已打断 · 未判定",
  statusNotCompleted: "⚖️ 本轮未正常结束 · 未判定",
  configStatusUsed: "本会话已干预：{value}",
};

/** 文案键；动态取文案时（如配置面板的字段名）用它约束。 */
export type MessageKey = keyof typeof MESSAGES;

/** 取一条文案并把 {name} 占位符换成传入的值。 */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const template: string = MESSAGES[key];
  if (!params) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (_placeholder, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`Missing message value for ${name}`);
    return String(value);
  });
}
